'use strict';

const sharp = require('sharp');
const { readBoundedJson } = require('../llms/bounds');
const { recordImageResponse } = require('../protection/work');
const { validatePhrasebookImageRequest, validatePhrasebookImageResponse } = require('../schema');
const { buildStampSheetPrompt } = require('./prompt');
const { sheetSeed, readSheet, cutSheet, stampSprite } = require('./stamps');
const log = require('../log');

const IMAGE_MODEL = 'google/gemini-3.1-flash-lite-image';
// OpenRouter serves this model from Google Vertex and Google AI Studio at the same price; pin Vertex
// standard global tier with no fallbacks, no data collection, and explicit output/price caps so prompt
// injection or tier shifts cannot overshoot IMAGE_RESERVE_MICROS.
const IMAGE_PROVIDER = 'google-vertex/global';
const IMAGE_MAX_TOKENS = 2048;
const IMAGE_MAX_PRICE = Object.freeze({ prompt: 0.25, completion: 1.5 });
const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_BASE64_LENGTH = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 6 * 1024 * 1024;
const MAX_PIXELS = 4_000_000;
const TOTAL_TIMEOUT_MS = 120_000;
const PNG_PREFIX = 'data:image/png;base64,';
const SHEET_URL = /^data:image\/(png|jpeg);base64,/u;
const SIGNATURES = {
  png: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  jpeg: Buffer.from([0xff, 0xd8, 0xff]),
};

function requestError(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function parsePhrasebookImageRequest(body) {
  try {
    validatePhrasebookImageRequest(body);
  } catch (error) {
    throw requestError(error.message);
  }
  return { stamps: body.stamps, ...(body.token !== undefined ? { token: body.token } : {}) };
}

// Race cancellation as well as forwarding it: a stalled transport must not hold
// the route open after the request deadline or client disconnect.
async function boundedWork(work, parentSignal, timeoutMs) {
  if (parentSignal?.aborted) throw parentSignal.reason || new Error('Request cancelled');
  const controller = new AbortController();
  const forward = () => controller.abort(parentSignal.reason || new Error('Request cancelled'));
  parentSignal?.addEventListener('abort', forward, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('Image request timed out')), timeoutMs);
  let onAbort;
  const cancelled = new Promise((resolve, reject) => {
    onAbort = () => reject(controller.signal.reason);
    if (controller.signal.aborted) onAbort();
    else controller.signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([work(controller.signal), cancelled]);
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener('abort', onAbort);
    parentSignal?.removeEventListener('abort', forward);
  }
}

async function readJson(response) {
  let data;
  try {
    data = await readBoundedJson(response, MAX_BASE64_LENGTH + 64 * 1024);
    recordImageResponse(response, data);
  } catch (error) {
    recordImageResponse(response, undefined, error);
    throw error;
  }
  if (!response.ok) throw new Error('Image provider request failed');
  return data;
}

// The one inline sheet in a chat-completions reply: `choices[0].message.images[0].image_url.url`, a PNG
// or JPEG data URL. Remote URLs are never fetched.
function sheetDataUrl(generated) {
  const images = Array.isArray(generated?.choices) && generated.choices.length === 1
    ? generated.choices[0]?.message?.images : undefined;
  if (!Array.isArray(images) || images.length !== 1) throw new Error('Expected one generated image');
  const url = images[0]?.image_url?.url;
  if (typeof url !== 'string') throw new Error('Expected an inline image');
  return url;
}

function decodeSheet(url) {
  const match = SHEET_URL.exec(url);
  const base64 = match && url.slice(match[0].length);
  if (!base64 || base64.length > MAX_BASE64_LENGTH || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(base64)) {
    throw new Error('Invalid image encoding');
  }
  const format = match[1];
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_FILE_BYTES || !bytes.subarray(0, SIGNATURES[format].length).equals(SIGNATURES[format])) {
    throw new Error('Invalid image file');
  }
  return { format, bytes };
}

// Fully decodes the sheet within the pixel bound; decoder warnings (corrupt data) reject it.
async function readGeneratedSheet({ format, bytes }) {
  const options = { limitInputPixels: MAX_PIXELS, failOn: 'warning' };
  const metadata = await sharp(bytes, options).metadata();
  if (metadata.format !== format || !metadata.width || !metadata.height
      || metadata.width * metadata.height > MAX_PIXELS || (metadata.pages || 1) !== 1) {
    throw new Error('Invalid image dimensions or format');
  }
  return readSheet(bytes, options);
}

function reportedCost(result) {
  const cost = result?.usage?.cost;
  return typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : null;
}

async function performPhrasebookImage(body, { signal, fetchImpl = fetch } = {}) {
  const { stamps } = parsePhrasebookImageRequest(body);
  const prompt = buildStampSheetPrompt(stamps);
  const startedAt = performance.now();
  // The step in progress, logged on failure: credentials, call, envelope, decode, cut or assemble.
  let step = 'credentials';
  try {
    if (!process.env.OPENROUTER_API_KEY) throw new Error('Image credentials unavailable');
    return await boundedWork(async (pipelineSignal) => {
      step = 'call';
      const generated = await readJson(await fetchImpl(CHAT_URL, {
        method: 'POST',
        redirect: 'error',
        signal: pipelineSignal,
        headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: IMAGE_MODEL, messages: [{ role: 'user', content: prompt }],
          modalities: ['image', 'text'], image_config: { aspect_ratio: '16:9' },
          max_tokens: IMAGE_MAX_TOKENS, reasoning: { effort: 'minimal' },
          provider: { only: [IMAGE_PROVIDER], allow_fallbacks: false, data_collection: 'deny', max_price: IMAGE_MAX_PRICE } }),
      }));
      const stageDurationMs = Math.round(performance.now() - startedAt);
      const costUsd = reportedCost(generated);
      step = 'envelope';
      const url = sheetDataUrl(generated);
      step = 'decode';
      const file = decodeSheet(url);
      const sheet = await readGeneratedSheet(file);
      step = 'cut';
      const cut = cutSheet(sheet);
      if (cut.problems.length) throw new Error('Sheet did not cut into two rows of four stamps');
      step = 'assemble';
      const art = await stampSprite(cut.stamps, sheetSeed(file.bytes));
      if (pipelineSignal.aborted) throw pipelineSignal.reason;
      const response = {
        artwork: {
          sprite: { dataUrl: PNG_PREFIX + art.sprite.png.toString('base64'), mediaType: 'image/png',
            width: art.sprite.width, height: art.sprite.height },
          layout: {
            version: 1,
            emblem: 0,
            lattice: art.lattice,
            tile: art.tile,
            stamps: art.stamps.map(({ width, height, rotation, base, accent, tint }) => ({ width, height, rotation, base, accent, tint })),
          },
        },
        usage: { model: IMAGE_MODEL, costUsd, durationMs: Math.round(performance.now() - startedAt),
          stages: [{ provider: 'openrouter', model: IMAGE_MODEL, costUsd, durationMs: stageDurationMs }] },
      };
      return validatePhrasebookImageResponse(response);
    }, signal, TOTAL_TIMEOUT_MS);
  } catch {
    // Do not expose upstream bodies, URLs, authorization headers, or keys.
    throw Object.assign(new Error('Phrasebook illustration failed'), { status: 502, failureStep: step });
  }
}

async function handlePhrasebookImage(req, res, opts = {}) {
  const controller = new AbortController();
  let disconnected = false;
  const disconnect = () => {
    disconnected = true;
    controller.abort(new Error('Client disconnected'));
  };
  const close = () => { if (!res.writableEnded) disconnect(); };
  const forward = () => controller.abort(opts.signal.reason || new Error('Request cancelled'));
  if (opts.signal?.aborted) forward();
  else opts.signal?.addEventListener('abort', forward, { once: true });
  req.once?.('aborted', disconnect);
  res.once?.('close', close);
  if (req.aborted || res.destroyed) disconnect();
  try {
    const response = await performPhrasebookImage(req.body, { ...opts, signal: controller.signal });
    log.info({ event: 'usage', route: 'phrasebook-image', ...response.usage, failureLevel: 0 });
    if (!disconnected && !res.destroyed) return res.status(200).json(response);
  } catch (error) {
    const status = error.status || 502;
    if (status === 400) {
      log.warn({ event: 'request_invalid', route: 'phrasebook-image', failureLevel: 2, status }, { error });
    } else {
      log.error({ event: 'request_failed', route: 'phrasebook-image', failureLevel: 2, status,
        ...(error.failureStep ? { failureStep: error.failureStep } : {}) }, { error });
    }
    if (!disconnected && !res.destroyed) return res.status(status).json({ error: error.message });
  } finally {
    opts.signal?.removeEventListener('abort', forward);
    req.removeListener?.('aborted', disconnect);
    res.removeListener?.('close', close);
  }
}

module.exports = { performPhrasebookImage, handlePhrasebookImage, parsePhrasebookImageRequest };
