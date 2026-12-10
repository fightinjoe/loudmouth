const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join, resolve } = require('node:path');

const ENV_LOADED_FLAG = '--loudmouth-env-loaded';
const CAPTURE_DIRECTORY = join(__dirname, '..', 'tmp');

function readCliPort(args) {
  let value;
  let found = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--port') {
      if (found || index + 1 >= args.length) {
        throw new Error('--port must be provided once with a value');
      }
      found = true;
      value = args[index + 1];
      index += 1;
    } else if (argument.startsWith('--port=')) {
      if (found) {
        throw new Error('--port must be provided once with a value');
      }
      found = true;
      value = argument.slice('--port='.length);
    }
  }

  return found ? value : undefined;
}

function validatePort(value, source) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 65535) {
    throw new Error(`${source} must be an integer from 1 to 65535`);
  }
}

// Chooses the handler once at startup and refuses a configuration that would answer every request with 503.
function selectTranslate(api) {
  if (process.env.PROTECTION_ENV === 'local') {
    // Kept outside api/src so that no deployed artifact contains it.
    const { localProtection } = require('../dev/local-protection');
    const translate = api.createTranslate(localProtection());
    console.warn('PROTECTION_ENV=local: identity, App Check and the ledger are skipped. '
      + 'Anyone who can reach this port can spend the provider credentials.');
    return translate;
  }
  try {
    require('./protection/identity').loadProtectionConfig();
  } catch {
    console.error('The API is not configured for admission, so every request would be answered with 503. '
      + 'Set PROTECTION_ENV=local in api/.env to develop without Firebase, or complete the '
      + 'PROTECTION_ENV=development variables: docs/api/operations.md#local-development');
    process.exit(1);
  }
  return api.translate;
}

if (process.argv[2] === ENV_LOADED_FLAG) {
  process.argv.splice(2, 1);

  const args = process.argv.slice(2);
  const cliPort = readCliPort(args);
  if (cliPort !== undefined) {
    validatePort(cliPort, '--port');
  } else if (process.env.PORT !== undefined) {
    validatePort(process.env.PORT, 'PORT');
  }

  // Kept outside api/src so that no deployed artifact contains it.
  const { createRequestLog, pruneCaptures } = require('../dev/request-log');
  try {
    pruneCaptures(CAPTURE_DIRECTORY);
  } catch (error) {
    console.error(`Unable to prune old captures in api/tmp: ${error.message}`);
  }
  const raw = args.includes('--raw');
  const requestLog = createRequestLog({ directory: CAPTURE_DIRECTORY, raw, color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR });
  require('./log').setDevelopmentSink(requestLog.sink);

  const api = require('./index');
  const translate = selectTranslate(api);
  require('./server').start(requestLog.wrap(translate), cliPort ?? process.env.PORT ?? 8080);
  console.log(raw
    ? 'Log events print as JSON (--raw) and are appended to api/tmp/api.log.'
    : 'Each request prints a summary here. Log events: api/tmp/api.log; requests and failure details: api/tmp/. Start with --raw for JSON events.');
} else {
  const apiDirectory = resolve(__dirname, '..');
  const envFiles = ['.env', '.env.local']
    .map((name) => join(apiDirectory, name))
    .filter(existsSync);
  const envArguments = envFiles.map((file) => `--env-file=${file}`);
  const child = spawn(
    process.execPath,
    [...envArguments, __filename, ENV_LOADED_FLAG, ...process.argv.slice(2)],
    { env: process.env, stdio: 'inherit' },
  );

  child.on('error', (error) => {
    console.error(`Unable to start the API development server: ${error.message}`);
    process.exitCode = 1;
  });
  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exitCode = code;
    }
  });
}
