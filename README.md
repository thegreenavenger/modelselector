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

```sh
# 1. a local model (Ollama shown; needs a large context window. See "Gotchas")
OLLAMA_CONTEXT_LENGTH=32768 ollama serve &
ollama pull qwen3-coder:30b

# 2. ModelSelector
git clone https://github.com/thegreenavenger/modelselector && cd modelselector
npm link                       # puts `msel` on your PATH (no dependencies to install)

# 3. use Claude Code as usual, through the proxy
msel claude                    # starts the proxy if needed, then launches `claude`
```

Or run the pieces yourself: `msel start` in one terminal (it logs every routing decision), and `ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude` in another.

## Choosing where requests go

| How | What it does |
|---|---|
| **auto** (default) | Main conversation → Claude. Claude Code's background requests (Haiku tier: titles, summaries, etc.) → local. If Claude returns **429/529** (rate or usage limit), the request is retried on the local model. If the local server is down, everything stays on Claude. |
| `/model local:qwen3-coder:30b` | Inside Claude Code: this session uses a local model. Any model your local server has works after `local:`. Never falls back to cloud. |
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
| `MS_LOCAL_API_KEY` | `local` |
| `MS_CLOUD_URL` | `https://api.anthropic.com` |

## Gotchas

- **Context length.** Claude Code's system prompt plus tool definitions is ~50 KB before you type anything. Give the local model at least a 32k context (`OLLAMA_CONTEXT_LENGTH=32768`) or it will silently truncate and behave strangely.
- **Tool calling quality.** Claude Code is an agent: it relies on the model calling tools correctly. Coding-tuned models with solid tool use (e.g. `qwen3-coder:30b`) work; 1–3B models chat fine but struggle with real tasks.
- **`[claude-code:unrecognized_model]` warning.** Printed when you use a `local:` model name. Harmless.
- **Thinking signatures.** Claude signs its thinking blocks; local models don't. When a conversation moves from local back to Claude, ModelSelector drops the unsigned blocks, otherwise the API would reject the request.
- **Terms of use.** ModelSelector forwards Claude Code's own requests unchanged and never stores or reuses your credentials, but you're responsible for using your Claude plan within [Anthropic's terms](https://www.anthropic.com/legal). An API key (`ANTHROPIC_API_KEY`) works the same way.

## How it works

| File | Role |
|---|---|
| `src/router.js` | Pure function: request + mode + local health → `{target, model, reason}`. All routing policy lives here. |
| `src/sanitize.js` | Rewrites a request when it crosses backends (strip cloud-only fields for local; drop unsigned thinking for cloud). |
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
