#!/usr/bin/env node
// msel: tiny CLI around the ModelSelector proxy.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const port = process.env.MS_PORT ?? 8787;
const base = `http://127.0.0.1:${port}`;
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
      spawn(process.execPath, [server], { detached: true, stdio: 'ignore' }).unref();
      for (let i = 0; i < 20 && !(await running()); i++) await new Promise((r) => setTimeout(r, 100));
    }
    const child = spawn('claude', args, { stdio: 'inherit', env: { ...process.env, ANTHROPIC_BASE_URL: base } });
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
