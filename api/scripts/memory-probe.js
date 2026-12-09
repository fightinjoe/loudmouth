#!/usr/bin/env node
'use strict';

// Measures the API server's memory under refused, oversized and held request bodies and under
// maximum-size image work, in a Docker container limited like a Cloud Run instance. Local only: it
// sends nothing to a deployed environment and makes no provider call. Method and past results:
// docs/api/memory-probe.md.
//
// Usage, from api/:
//   node scripts/memory-probe.js [--memory 512m] [--cpus 1] [--stubs valid,noisy] [--quick] [--keep-image]
//
//   --memory, --cpus  the container's limits (defaults: Cloud Run's 512m and 1)
//   --stubs           image stubs to run, each in a fresh container (default: valid,noisy)
//   --quick           80 and 250 bodies and 1 and 4 images only, without the repeats
//   --keep-image      keep the built image for another run
//
// Needs Docker. The base image is public, so the build runs with a temporary Docker configuration
// without credential helpers (a missing docker-credential-* helper otherwise stops the build).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { BODY_LIMITS } = require('../src/protection/body');
const { imageRequest, bodyOfSize } = require('./memory-probe-stubs');

const API_DIR = path.join(__dirname, '..');
const IMAGE = 'hatchphrase-memory-probe';
const ORIGIN = 'https://probe.invalid';
const BODY_ROUTE = '/phrase-breakdown';
const MIB = 1024 * 1024;

function parseArgs(argv) {
  const options = { memory: '512m', cpus: '1', stubs: ['valid', 'noisy'], quick: false, keepImage: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === '--memory') options.memory = value();
    else if (arg === '--cpus') options.cpus = value();
    else if (arg === '--stubs') options.stubs = value().split(',').map(stub => stub.trim()).filter(Boolean);
    else if (arg === '--quick') options.quick = true;
    else if (arg === '--keep-image') options.keepImage = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!/^\d+[kmg]$/i.test(options.memory)) throw new Error('--memory takes a Docker size such as 512m or 1g');
  if (!(Number(options.cpus) > 0)) throw new Error('--cpus takes a positive number');
  if (!options.stubs.length || options.stubs.some(stub => !['valid', 'noisy'].includes(stub))) throw new Error('--stubs takes valid, noisy or both');
  return options;
}

// The scenarios, in order. Body scenarios use the route with the largest body limit.
function scenarios({ quick }) {
  const counts = quick ? [80, 250] : [80, 250, 1000];
  const list = [];
  for (const kind of ['oversize', 'limit', 'held']) for (const count of counts) list.push({ kind, count });
  for (const count of quick ? [1, 4] : [1, 4, 8]) list.push({ kind: 'image', count });
  if (!quick) for (let run = 1; run <= 5; run++) list.push({ kind: 'image', count: 4, label: `4 images, run ${run} of 5` });
  list.push({ kind: 'mixed', count: 4, held: quick ? 250 : 1000 });
  return list;
}

function describe(scenario) {
  if (scenario.label) return scenario.label;
  const { kind, count, held } = scenario;
  return {
    oversize: `${count} oversized bodies (twice the limit, streamed)`,
    limit: `${count} bodies at the limit, parsed then refused`,
    held: `${count} bodies at the limit held open`,
    image: `${count} image${count === 1 ? '' : 's'} at once`,
    mixed: `${count} images with ${held} bodies held open`,
  }[kind];
}

function docker(args, options = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();
}

// A Docker configuration that keeps the current context but no credential helpers.
function dockerConfig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-probe-docker-'));
  const home = path.join(os.homedir(), '.docker');
  let config = {};
  try { config = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')); } catch { /* no configuration */ }
  const kept = config.currentContext ? { currentContext: config.currentContext } : {};
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(kept));
  if (fs.existsSync(path.join(home, 'contexts'))) fs.symlinkSync(path.join(home, 'contexts'), path.join(dir, 'contexts'));
  return dir;
}

function getJson(port, url) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url }, res => {
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => { try { resolve(JSON.parse(text)); } catch (error) { reject(error); } });
    }).on('error', reject);
  });
}

async function waitForProbe(port, timeoutMs = 60000) {
  const started = Date.now();
  for (;;) {
    try { return await getJson(port, '/'); } catch (error) {
      if (Date.now() - started > timeoutMs) throw new Error(`The probe did not start: ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
}

// One body request on a raw socket, so it can be streamed past the limit or left unfinished.
function sendBody(port, kind, { holdMs = 4000 } = {}) {
  const limit = BODY_LIMITS[BODY_ROUTE];
  return new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1');
    let status = 'none';
    let done = false;
    const finish = result => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(result);
    };
    const head = length => `POST ${BODY_ROUTE} HTTP/1.1\r\nHost: probe\r\nOrigin: ${ORIGIN}\r\nContent-Type: application/json\r\n`
      + (length === undefined ? 'Transfer-Encoding: chunked\r\n' : `Content-Length: ${length}\r\n`) + '\r\n';
    socket.setTimeout(60000, () => finish('timeout'));
    socket.on('data', data => {
      const match = /^HTTP\/1\.1 (\d+)/.exec(data.toString());
      if (match) status = match[1];
      if (kind !== 'held') finish(status);
    });
    socket.on('error', error => finish(status === 'none' ? `error ${error.code || error.message}` : status));
    socket.on('close', () => finish(status === 'none' ? 'closed' : status));
    socket.on('connect', async () => {
      if (kind === 'oversize') {
        socket.write(head());
        const chunk = 'x'.repeat(16384);
        for (let sent = 0; sent < limit * 2 && !done; sent += chunk.length) {
          socket.write(`${chunk.length.toString(16)}\r\n${chunk}\r\n`);
          await new Promise(resolve => setImmediate(resolve));
        }
      } else {
        const body = bodyOfSize(limit);
        socket.write(head(Buffer.byteLength(body)) + (kind === 'held' ? body.slice(0, -1) : body));
        if (kind === 'held') setTimeout(() => finish('held'), holdMs);
      }
    });
  });
}

function sendImage(port) {
  const body = JSON.stringify(imageRequest());
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: '/phrasebook-image', method: 'POST', agent: false,
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => {
      res.resume();
      res.on('end', () => resolve(String(res.statusCode)));
    });
    req.on('error', error => resolve(`error ${error.code || error.message}`));
    req.end(body);
  });
}

function tally(results) {
  const counts = {};
  for (const result of results) counts[result] = (counts[result] || 0) + 1;
  return Object.entries(counts).map(([result, n]) => `${n} × ${result}`).join(', ');
}

async function runScenario(ports, scenario) {
  await getJson(ports.memory, '/reset');
  let results;
  if (scenario.kind === 'image') {
    results = await Promise.all(Array.from({ length: scenario.count }, () => sendImage(ports.api)));
  } else if (scenario.kind === 'mixed') {
    const held = Promise.all(Array.from({ length: scenario.held }, () => sendBody(ports.api, 'held', { holdMs: 6000 })));
    await new Promise(resolve => setTimeout(resolve, 1000));
    results = await Promise.all(Array.from({ length: scenario.count }, () => sendImage(ports.api)));
    await held;
  } else {
    results = await Promise.all(Array.from({ length: scenario.count }, () => sendBody(ports.api, scenario.kind)));
  }
  await new Promise(resolve => setTimeout(resolve, 200));
  const report = await getJson(ports.memory, '/');
  return { scenario: describe(scenario), outcome: tally(results), peakRssMiB: Math.round(report.peak.rss / MIB),
    peakHeapMiB: Math.round(report.peak.heapUsed / MIB), afterRssMiB: Math.round(report.now.rss / MIB) };
}

function table(rows) {
  const lines = ['| Load | Outcome | Peak RSS | Peak heap | RSS after |', '|---|---|---|---|---|'];
  for (const row of rows) lines.push(`| ${row.scenario} | ${row.outcome} | ${row.peakRssMiB} MiB | ${row.peakHeapMiB} MiB | ${row.afterRssMiB} MiB |`);
  return lines.join('\n');
}

async function probe(options, env) {
  const name = `${IMAGE}-${process.pid}`;
  docker(['run', '-d', '--name', name, `--memory=${options.memory}`, `--memory-swap=${options.memory}`, `--cpus=${options.cpus}`,
    '-e', 'NODE_ENV=production', '-e', `STUB=${options.stub}`, '-p', '127.0.0.1::8080', '-p', '127.0.0.1::8081', IMAGE], { env });
  try {
    const port = inner => Number(docker(['port', name, String(inner)], { env }).split('\n')[0].split(':').pop());
    const ports = { api: port(8080), memory: port(8081) };
    const ready = await waitForProbe(ports.memory);
    const rows = [{ scenario: 'Idle, stub loaded', outcome: '—', peakRssMiB: Math.round(ready.now.rss / MIB),
      peakHeapMiB: Math.round(ready.now.heapUsed / MIB), afterRssMiB: Math.round(ready.now.rss / MIB) }];
    for (const scenario of scenarios(options)) {
      const row = await runScenario(ports, scenario);
      rows.push(row);
      process.stderr.write(`  ${row.scenario}: ${row.peakRssMiB} MiB\n`);
    }
    const oom = docker(['inspect', name, '--format', '{{.State.OOMKilled}}'], { env }) === 'true';
    return { ready, rows, oom };
  } finally {
    try { docker(['rm', '-f', name], { env }); } catch { /* already gone */ }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const configDir = dockerConfig();
  const env = { ...process.env, DOCKER_CONFIG: configDir };
  try {
    try { docker(['info', '--format', '{{.ServerVersion}}'], { env }); } catch {
      throw new Error('Docker is not running or not installed.');
    }
    process.stderr.write('Building the probe image…\n');
    execFileSync('docker', ['build', '-q', '-f', 'config/memory-probe.Dockerfile', '-t', IMAGE, '.'], { cwd: API_DIR, env, stdio: ['ignore', 'ignore', 'inherit'] });
    const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: API_DIR, encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'src', 'scripts', 'config'], { cwd: API_DIR, encoding: 'utf8' }).trim() ? ' (with uncommitted changes)' : '';
    console.log(`# Memory probe, ${new Date().toISOString().slice(0, 10)}, commit ${commit}${dirty}\n`);
    console.log(`Container limits: --memory=${options.memory}, --cpus=${options.cpus}. Body scenarios use ${BODY_ROUTE} (limit ${BODY_LIMITS[BODY_ROUTE]} bytes). Memory in MiB.\n`);
    for (const stub of options.stubs) {
      process.stderr.write(`Running the ${stub} sheet…\n`);
      const result = await probe({ ...options, stub }, env);
      console.log(`## ${stub === 'valid' ? 'Valid' : 'Noisy'} sheet (${result.ready.pngBytes} bytes, Node ${result.ready.node})\n`);
      console.log(table(result.rows));
      console.log(`\nOut-of-memory stop: ${result.oom ? 'yes' : 'no'}.\n`);
    }
  } finally {
    if (!options.keepImage) { try { docker(['rmi', IMAGE], { env }); } catch { /* not built */ } }
    fs.rmSync(configDir, { recursive: true, force: true });
  }
}

module.exports = { parseArgs, scenarios, describe, tally, sendBody, sendImage, dockerConfig };

if (require.main === module) {
  main().catch(error => {
    console.error(`memory-probe: ${error.message}`);
    process.exit(1);
  });
}
