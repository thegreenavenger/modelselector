#!/usr/bin/env node
// msel: tiny CLI around the ModelSelector proxy.
import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';

const base = `http://127.0.0.1:${config.port}`;
const logFile = join(tmpdir(), 'modelselector.log');
const [cmd, ...args] = process.argv.slice(2);

async function running() {
  try { return (await fetch(`${base}/_ms/status`)).ok; } catch { return false; }
}

switch (cmd) {
  case 'start':
    await import('../src/server.js');
    break;

  case 'status':
    if (!(await running())) { console.error(`proxy not running on ${base}. Start it with: msel start`); process.exit(1); }
    console.log(await (await fetch(`${base}/_ms/status`)).text());
    break;

  case 'mode': {
    const r = await fetch(`${base}/_ms/mode`, { method: 'POST', body: JSON.stringify({ mode: args[0] }) }).catch(() => null);
    if (!r) { console.error(`proxy not running on ${base}`); process.exit(1); }
    console.log(await r.text());
    process.exit(r.ok ? 0 : 1);
  }

  case 'claude': {
    // Launch Claude Code pointed at the proxy, starting the proxy if needed.
    if (!(await running())) {
      const server = fileURLToPath(new URL('../src/server.js', import.meta.url));
      const out = openSync(logFile, 'a');
      spawn(process.execPath, [server], { detached: true, stdio: ['ignore', out, out] }).unref();
      for (let i = 0; i < 20 && !(await running()); i++) await new Promise((r) => setTimeout(r, 100));
      console.error(`ModelSelector started in the background. Routing log: ${logFile}`);
    }
    const localId = `local:${config.localModel}`;
    const env = {
      // Point Claude Code at the proxy.
      ANTHROPIC_BASE_URL: base,
      // Put the local model in Claude Code's /model picker.
      ANTHROPIC_CUSTOM_MODEL_OPTION: localId,
      ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: `Local · ${config.localModel}`,
      ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION: 'Runs on your machine via ModelSelector',
      // Claude Code assumes 1M tokens for model IDs it doesn't know, so it would
      // never compact before overflowing the local model. This applies only to
      // unrecognized (local:…) IDs; Claude models keep their real windows.
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(config.localContextTokens),
      ...process.env, // anything the user set explicitly wins
    };
    const child = spawn('claude', args, { stdio: 'inherit', env });
    child.on('exit', (code) => process.exit(code ?? 0));
    break;
  }

  default:
    console.log(`usage:
  msel start              run the proxy in the foreground (logs each routing decision)
  msel claude [args…]     launch Claude Code through the proxy (starts it if needed)
  msel mode auto|cloud|local
  msel status`);
}
