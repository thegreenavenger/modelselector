// Request rewriting needed when a conversation crosses between backends.

// Fields that only mean something to Anthropic's API. Ollama ignores most of
// them today, but `metadata` carries account/device ids that have no reason
// to reach another process, and the rest are dropped to keep local requests lean.
const CLOUD_ONLY_FIELDS = ['metadata', 'context_management', 'output_config', 'thinking'];

/** Rewrite a request for the local model. Returns a new object. */
export function forLocal(body, model, maxTokens) {
  const out = { ...body, model };
  for (const f of CLOUD_ONLY_FIELDS) delete out[f];
  if (out.max_tokens > maxTokens) out.max_tokens = maxTokens;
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
