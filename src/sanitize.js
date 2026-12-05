// Request rewriting needed when a conversation crosses between backends.

// Fields that only mean something to Anthropic's API. Ollama ignores most of
// them today, but `metadata` carries account/device ids that have no reason
// to reach another process, and the rest are dropped to keep local requests lean.
const CLOUD_ONLY_FIELDS = ['metadata', 'context_management', 'output_config', 'thinking'];

// Content block types a plain Messages API implementation (Ollama, LM Studio)
// understands. Anything else is an Anthropic beta the local server can't use.
const STANDARD_BLOCKS = new Set(['text', 'image', 'document', 'tool_use', 'tool_result', 'thinking', 'redacted_thinking']);

/** Rewrite a request for the local model. Returns a new object. */
export function forLocal(body, model, maxTokens) {
  const out = { ...body, model, ...normalizeConversation(body) };
  for (const f of CLOUD_ONLY_FIELDS) delete out[f];
  if (out.max_tokens > maxTokens) out.max_tokens = maxTokens;
  return out;
}

/**
 * Claude Code uses newer Anthropic API features that local servers don't
 * implement, and silently mishandle:
 *  - `role: "system"` messages mid-conversation (most of Claude Code's
 *    instructions now arrive this way) → appended to the top-level `system`.
 *  - `tool_addition` blocks that add tools mid-conversation (MCP tools, etc.)
 *    → merged into the top-level `tools` list.
 *  - Server-side tools (`type: "web_search_…"` etc.) the local server can't run → dropped.
 * Without this, the local model sees a garbled prompt and tends to write tool
 * calls as plain text instead of making them.
 */
export function normalizeConversation(body) {
  const system = typeof body.system === 'string'
    ? [{ type: 'text', text: body.system }]
    : [...(body.system ?? [])];
  const tools = (body.tools ?? []).filter((t) => !t.type || t.type === 'custom');
  const seen = new Set(tools.map((t) => t.name));
  const messages = [];

  for (const m of body.messages ?? []) {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [];
    const kept = [];
    for (const c of blocks) {
      if (c.type === 'tool_addition') {
        const def = c.tool?.definition;
        if (def?.name && !seen.has(def.name)) {
          seen.add(def.name);
          tools.push({ name: def.name, description: def.description, input_schema: def.input_schema });
        }
      } else if (m.role === 'system') {
        if (c.type === 'text') system.push({ type: 'text', text: c.text });
      } else if (STANDARD_BLOCKS.has(c.type)) {
        kept.push(c);
      }
    }
    if (m.role === 'system' || !kept.length) continue;
    // Removing system messages can leave two turns from the same role in a row; merge them.
    const prev = messages[messages.length - 1];
    if (prev?.role === m.role) prev.content = [...prev.content, ...kept];
    else messages.push({ role: m.role, content: kept });
  }

  const out = { messages };
  if (system.length) out.system = system;
  if (tools.length) out.tools = tools;
  return out;
}

/**
 * Local models return `thinking` blocks without the cryptographic `signature`
 * Anthropic attaches to its own. If the user switches a conversation from
 * local back to Claude, the API rejects those blocks, so drop them.
 * Returns null when nothing needed changing (so the caller can forward the
 * original bytes untouched).
 */
export function forCloud(body) {
  if (!Array.isArray(body.messages)) return null;
  let changed = false;
  const messages = body.messages.map((m) => {
    if (m.role !== 'assistant' || !Array.isArray(m.content)) return m;
    const content = m.content.filter((c) => {
      const unsigned = c.type === 'thinking' && !c.signature;
      if (unsigned) changed = true;
      return !unsigned;
    });
    // An assistant turn can't be empty; keep a placeholder if it was all thinking.
    return { ...m, content: content.length ? content : [{ type: 'text', text: '(…)' }] };
  });
  return changed ? { ...body, messages } : null;
}
