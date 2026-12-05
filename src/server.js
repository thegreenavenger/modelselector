#!/usr/bin/env node
// ModelSelector: a tiny Anthropic-API proxy that sits between Claude Code and
// the world. Claude-bound requests pass through byte-for-byte with the user's
// own credentials; requests chosen for local go to an Anthropic-compatible
// local server (Ollama ≥ 0.14, LM Studio, llama.cpp server, …).
//
//   Claude Code ──ANTHROPIC_BASE_URL──▶ ModelSelector ──┬─▶ api.anthropic.com
//                                                      └─▶ localhost:11434 (Ollama)

import http from 'node:http';
import { Readable } from 'node:stream';
import { config } from './config.js';
import { decide, shouldFallBackToLocal } from './router.js';
import { forLocal, forCloud } from './sanitize.js';
import { repairToolCalls, toSSE } from './repair.js';

const state = {
  mode: config.mode,
  localHealthy: false,
  stats: { cloud: 0, local: 0, fallback: 0 },
};

// ---- local health check ------------------------------------------------------
async function checkLocal() {
  try {
    const r = await fetch(new URL(config.localHealthPath, config.localUrl), { signal: AbortSignal.timeout(1500) });
    state.localHealthy = r.ok;
  } catch {
    state.localHealthy = false;
  }
}
await checkLocal();
setInterval(checkLocal, 10_000).unref();

// ---- upstream calls ----------------------------------------------------------
// Hop-by-hop / transport headers that must not be copied between connections.
const DROP_REQ = new Set(['host', 'connection', 'content-length', 'accept-encoding', 'keep-alive', 'transfer-encoding']);
const DROP_RES = new Set(['content-encoding', 'content-length', 'connection', 'keep-alive', 'transfer-encoding']);

function cloudHeaders(incoming) {
  const h = {};
  for (const [k, v] of Object.entries(incoming)) if (!DROP_REQ.has(k)) h[k] = v;
  return h;
}

function callCloud(req, path, rawBody) {
  return fetch(new URL(path, config.cloudUrl), {
    method: req.method,
    headers: cloudHeaders(req.headers),
    body: rawBody.length ? rawBody : undefined,
  });
}

// Local responses are fetched whole (not streamed) so tool calls the model
// wrote as text can be repaired before Claude Code sees them; then they're
// re-emitted in whichever format the client asked for.
async function respondLocal(body, res) {
  const upstream = await fetch(new URL('/v1/messages', config.localUrl), {
    method: 'POST',
    // Deliberately a fresh header set: the user's Anthropic token never
    // leaves for the local server.
    headers: {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      'x-api-key': config.localApiKey,
    },
    body: JSON.stringify({ ...body, stream: false }),
  });
  if (!upstream.ok) return pipe(upstream, res);

  const before = await upstream.json();
  const message = repairToolCalls(before, body.tools);
  if (message !== before) log('         repaired a tool call the local model wrote as text');

  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.end(toSSE(message));
  } else {
    json(res, 200, message);
  }
}

async function pipe(upstream, res) {
  const headers = {};
  upstream.headers.forEach((v, k) => { if (!DROP_RES.has(k)) headers[k] = v; });
  res.writeHead(upstream.status, headers);
  if (upstream.body) Readable.fromWeb(upstream.body).pipe(res);
  else res.end();
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function json(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj, null, 2) + '\n');
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---- request handling --------------------------------------------------------
async function handleMessages(req, res, path, raw) {
  const body = JSON.parse(raw.toString('utf8'));
  const d = decide({ body, mode: state.mode, localModel: config.localModel, localHealthy: state.localHealthy });

  if (d.target === 'local') {
    state.stats.local++;
    log(`→ local  ${d.model.padEnd(28)} ${d.reason}`);
    return respondLocal(forLocal(body, d.model, config.localMaxTokens), res);
  }

  const rewritten = forCloud(body);
  const upstream = await callCloud(req, path, rewritten ? Buffer.from(JSON.stringify(rewritten)) : raw);

  if (shouldFallBackToLocal({ status: upstream.status, mode: state.mode, requested: body.model ?? '', localHealthy: state.localHealthy })) {
    await upstream.body?.cancel();
    state.stats.fallback++;
    log(`→ local  ${config.localModel.padEnd(28)} fallback: cloud returned ${upstream.status}`);
    return respondLocal(forLocal(body, config.localModel, config.localMaxTokens), res);
  }

  state.stats.cloud++;
  log(`→ cloud  ${String(body.model).padEnd(28)} ${d.reason}${upstream.ok ? '' : ` (HTTP ${upstream.status})`}`);
  return pipe(upstream, res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    // Control API used by the `msel` CLI and the /local /cloud /auto commands.
    const status = () => ({ mode: state.mode, localModel: config.localModel, localUrl: config.localUrl, localHealthy: state.localHealthy, stats: state.stats });
    if (url.pathname === '/_ms/status') return json(res, 200, status());
    if (url.pathname === '/_ms/mode' && req.method === 'POST') {
      const mode = (JSON.parse((await readBody(req)).toString() || '{}').mode ?? '').trim();
      if (!mode) return json(res, 200, status()); // `/ms` with no argument
      if (!['auto', 'cloud', 'local'].includes(mode)) return json(res, 400, { error: 'mode must be auto|cloud|local' });
      state.mode = mode;
      log(`mode → ${mode}`);
      return json(res, 200, { mode });
    }

    const raw = await readBody(req);
    if (req.method === 'POST' && url.pathname === '/v1/messages') {
      return await handleMessages(req, res, req.url, raw);
    }
    // Everything else (count_tokens, model listing, …) goes to Anthropic untouched.
    return await pipe(await callCloud(req, req.url, raw), res);
  } catch (err) {
    log('error', err.message);
    if (!res.headersSent) json(res, 502, { type: 'error', error: { type: 'api_error', message: `ModelSelector: ${err.message}` } });
    else res.end();
  }
});

server.listen(config.port, '127.0.0.1', () => {
  log(`ModelSelector on http://127.0.0.1:${config.port}  mode=${state.mode}  local=${config.localModel} @ ${config.localUrl} (${state.localHealthy ? 'up' : 'DOWN'})`);
});
