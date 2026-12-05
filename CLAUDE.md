# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm test`: unit tests (`node:test`, no dependencies). Single test: `node --test --test-name-pattern "forCloud" test/`
- `npm start` / `msel start`: run the proxy in the foreground on `127.0.0.1:8787`
- `msel claude [args]`: start the proxy if needed and launch Claude Code through it
- End-to-end check (needs Ollama running): start the proxy on a spare port with a small model, e.g. `MS_PORT=8788 MS_LOCAL_MODEL=qwen3:1.7b npm start`, then `ANTHROPIC_BASE_URL=http://127.0.0.1:8788 claude -p --model local:qwen3:1.7b "hi" < /dev/null` and `--model sonnet` for the cloud path. The proxy log shows each routing decision.

## Architecture

A zero-dependency Node (ESM, Node ≥ 20) proxy that Claude Code reaches via `ANTHROPIC_BASE_URL`. Keep it dependency-free; small size is the point of the project.

- `src/router.js` is the **only** place routing policy lives: a pure `decide()` (request + mode + local health → target/model/reason) and `shouldFallBackToLocal()` (cloud 429/529 in auto mode). Add new routing rules here, with tests.
- `src/sanitize.js` handles requests that cross backends: `forLocal()` strips Anthropic-only fields (including `metadata`, which carries account ids) and caps `max_tokens`. `forCloud()` drops unsigned `thinking` blocks produced by local models, which the Anthropic API would reject. `forCloud()` returns `null` when nothing changed so the original bytes are forwarded untouched.
- `src/server.js` is plumbing: cloud requests are forwarded with the client's original headers (that's how a Claude subscription OAuth token or API key works with no configuration). Local requests get a **fresh header set**. Never forward the incoming `Authorization`/`x-api-key` to the local server. Non-`/v1/messages` paths always go to the cloud. `/_ms/status` and `/_ms/mode` are the control API (an empty mode on POST returns status; the `/ms` slash command relies on that).
- Local backends must speak the Anthropic Messages API natively (Ollama ≥ 0.14, LM Studio). There is intentionally no OpenAI-format translation layer.
- `claude-commands/ms.md` is a Claude Code slash command. Its `!` bash line must stay a single simple command: Claude Code's permission check rejects compound shell and `${VAR}` expansion there.
- All config is environment variables (`src/config.js`, `MS_*`).
