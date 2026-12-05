# ModelSelector

Use your Claude account in Claude Code **and** offload work to models running on your own machine. Switch automatically or on demand.

ModelSelector is a ~200-line, zero-dependency Node proxy. Claude Code talks to it instead of `api.anthropic.com`; it decides per request whether that request goes to Claude or to your local model.

```mermaid
flowchart LR
  CC[Claude Code] -- ANTHROPIC_BASE_URL --> MS[ModelSelector<br/>127.0.0.1:8787]
  MS -- passthrough, your own login --> A[api.anthropic.com]
  MS -- Anthropic Messages API --> L[Ollama / LM Studio / llama.cpp]
```

- **Cloud requests pass through byte-for-byte** with whatever credentials Claude Code already has (subscription login or API key). Nothing to configure.
- **Local requests go to any server that speaks the Anthropic Messages API.** Ollama (≥ 0.14) and LM Studio do this natively, so no format translation is needed.
- **Your Anthropic token is never sent to the local server.** Local requests get a fresh header set.

## Quick start

You need Claude Code (logged in), Node ≥ 20, and [Ollama](https://ollama.com) (or LM Studio).

**1. A local model with a 64k context window.** The download is the slow part (~18 GB for the default model; a few minutes to much longer depending on your connection).

```sh
ollama pull qwen3-coder:30b
```

Then give Ollama a 64k context. Interactive Claude Code sends ~16k tokens of instructions and tool definitions before you type anything, and it reserves room for the reply, so 32k shows "Context limit reached" immediately. Pick the line that matches how you run it:
- **Ollama app (macOS/Windows):** Settings → Context length → 64k. The app's setting overrides `OLLAMA_CONTEXT_LENGTH`, so setting the environment variable alone does nothing.
- **Running it yourself:** `OLLAMA_CONTEXT_LENGTH=65536 ollama serve`

**2. ModelSelector.** No dependencies, so this takes about a second:

```sh
git clone https://github.com/thegreenavenger/modelselector && cd modelselector
npm link        # puts `msel` on your PATH (or skip it and use: node bin/msel.js …)
```

**3. Use Claude Code as usual:**

```sh
msel claude     # starts the proxy in the background if needed, then launches `claude`
```

`msel claude` also adds **Local · qwen3-coder:30b** to Claude Code's `/model` picker and tells Claude Code the local model's real context size, so it compacts in time. The routing log is written to `$TMPDIR/modelselector.log`. To watch decisions live instead, run `msel start` in one terminal before `msel claude` in another.

Every `claude` flag works: `msel claude --model local:qwen3-coder:30b`, `msel claude -p "…"`, and so on.

**What to expect:** Claude responds as normal. On an M4 Pro, the first interactive local reply took ~45 s (model load plus a ~16k-token prompt). In testing, `qwen3-coder:30b` fixed a planted bug through Claude Code's Read/Edit tools in ~30 s.

## Choosing where requests go

| How | What it does |
|---|---|
| **auto** (default) | Main conversation → Claude. Claude Code's background requests (Haiku tier: titles, summaries, etc.) → local. If Claude returns **429/529** (rate or usage limit), the request is retried on the local model. If the local server is down, everything stays on Claude. |
| `/model` → **Local · …** | Inside Claude Code: this session uses the local model. For any other local model, type `/model local:<name>` (e.g. `local:llama3.2:3b`). Never falls back to cloud. |
| `/model sonnet` (etc.) | Back to Claude in the same conversation. History from the local model is cleaned up so the API accepts it. |
| `msel mode local` / `cloud` / `auto` | Force all traffic one way (from any terminal). |
| `/ms local` / `/ms cloud` / `/ms auto` / `/ms` | The same from inside Claude Code. Install once: `cp claude-commands/ms.md ~/.claude/commands/` |
| `msel status` | Mode, local health, and how many requests went where. |

Example log:

```
17:29:43 → cloud  claude-sonnet-5-5            auto: main model
17:29:45 → local  qwen3-coder:30b              model prefix
17:30:06 → local  qwen3-coder:30b              auto: background (haiku tier)
17:41:12 → local  qwen3-coder:30b              fallback: cloud returned 429
```

## Configuration

All environment variables, all optional:

| Variable | Default |
|---|---|
| `MS_PORT` | `8787` |
| `MS_MODE` | `auto` |
| `MS_LOCAL_URL` | `http://localhost:11434` (LM Studio: `http://localhost:1234`) |
| `MS_LOCAL_MODEL` | `qwen3-coder:30b` |
| `MS_LOCAL_MAX_TOKENS` | `8192` (Claude Code asks for up to 128k output tokens) |
| `MS_LOCAL_CONTEXT` | `65536`. The local model's context window; match your Ollama setting. `msel claude` passes it to Claude Code as `CLAUDE_CODE_MAX_CONTEXT_TOKENS`. |
| `MS_LOCAL_API_KEY` | `local` |
| `MS_CLOUD_URL` | `https://api.anthropic.com` |

## Gotchas

- **Context length.** An interactive Claude Code session sends ~100 KB (~16k tokens) of system prompt and tool definitions before you type anything; more MCP servers means more. Use a 64k window in both places: Ollama (or it silently truncates) and Claude Code (or it reports "Context limit reached"). The default model at 64k uses ~31 GB of memory. If you launch `claude` yourself instead of through `msel claude`, also set `CLAUDE_CODE_MAX_CONTEXT_TOKENS=65536`. Otherwise Claude Code assumes 1M tokens for `local:` models and never compacts in time.
- **"address already in use" from `ollama serve`.** The Ollama app is already running; use its settings instead (step 1).
- **Tool calling quality.** Claude Code is an agent: it relies on the model calling tools correctly. Coding-tuned models with solid tool use (e.g. `qwen3-coder:30b`) work; 1–3B models chat fine but struggle with real tasks.
- **`[claude-code:unrecognized_model]` warning.** Printed when you use a `local:` model name. Harmless.
- **Tool calls written as text.** Qwen3-Coder often writes a tool call as plain text (no opening `<tool_call>` tag), which Ollama can't parse, so Claude Code would just print it. ModelSelector converts these into real tool calls (`src/repair.js`). To do that it fetches local responses whole, so **local replies appear all at once rather than streaming**.
- **Newer Claude Code request features.** Claude Code sends some instructions as mid-conversation `system` messages and adds tools with `tool_addition` blocks. Local servers don't understand either, so ModelSelector folds them into the standard `system` and `tools` fields before forwarding.
- **Remote Control doesn't work through any proxy.** Claude Code disables `/remote-control` whenever `ANTHROPIC_BASE_URL` points anywhere but `api.anthropic.com`. Use plain `claude` for Remote Control sessions.
- **Thinking signatures.** Claude signs its thinking blocks; local models don't. When a conversation moves from local back to Claude, ModelSelector drops the unsigned blocks, otherwise the API would reject the request.
- **Terms of use.** ModelSelector forwards Claude Code's own requests unchanged and never stores or reuses your credentials, but you're responsible for using your Claude plan within [Anthropic's terms](https://www.anthropic.com/legal). An API key (`ANTHROPIC_API_KEY`) works the same way.

## How it works

| File | Role |
|---|---|
| `src/router.js` | Pure function: request + mode + local health → `{target, model, reason}`. All routing policy lives here. |
| `src/sanitize.js` | Rewrites a request when it crosses backends (for local: strip cloud-only fields, fold in system messages and `tool_addition` blocks; for cloud: drop unsigned thinking). |
| `src/repair.js` | Turns tool calls a local model wrote as text into real ones; re-emits the response as an SSE stream. |
| `src/server.js` | HTTP plumbing: health checks, streaming passthrough, 429 fallback, `/_ms/*` control API. |
| `bin/msel.js` | CLI. |

```sh
npm test    # node:test, no dependencies
```

## Existing alternatives

This is deliberately minimal. If you need more, these are mature options:

- **[Claude Code Router](https://github.com/musistudio/claude-code-router)**: the most complete. Many providers, format transformers, routing by task type (background, long context, web search), a UI. Built around API-key providers rather than passing your Claude login through.
- **[LiteLLM proxy](https://github.com/BerriAI/litellm)**: general-purpose LLM gateway that can present an Anthropic-compatible endpoint over 100+ backends.
- **Ollama directly** ([Anthropic compatibility docs](https://docs.ollama.com/api/anthropic-compatibility)): `ANTHROPIC_BASE_URL=http://localhost:11434 claude` runs Claude Code fully local. No switching, no Claude.

ModelSelector's niche: **keep Claude for the work that needs it and route the rest to local hardware, in the same session, with no setup beyond pointing Claude Code at it.**

## License

MIT
