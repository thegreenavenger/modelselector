// Pure routing logic: given a parsed /v1/messages request and the current
// state, decide whether it goes to Anthropic ("cloud") or the local model.
// No I/O here so it is trivially unit-testable.

export const LOCAL_PREFIX = 'local:';

/**
 * @param {object} p
 * @param {{model?: string}} p.body     parsed request body
 * @param {'auto'|'cloud'|'local'} p.mode
 * @param {string} p.localModel         default local model name
 * @param {boolean} p.localHealthy      result of the last local health check
 * @returns {{target: 'cloud'|'local', model: string, reason: string}}
 */
export function decide({ body, mode, localModel, localHealthy }) {
  const requested = body.model ?? '';

  // 1. Explicit per-request choice: `/model local:qwen3-coder:30b` in Claude Code.
  //    Never silently sent to the cloud. The user asked for local.
  if (requested.startsWith(LOCAL_PREFIX)) {
    const model = requested.slice(LOCAL_PREFIX.length) || localModel;
    return { target: 'local', model, reason: 'model prefix' };
  }

  // 2. Global manual override (toggled with `msel mode …` or /local, /cloud).
  if (mode === 'local') return { target: 'local', model: localModel, reason: 'mode=local' };
  if (mode === 'cloud') return { target: 'cloud', model: requested, reason: 'mode=cloud' };

  // 3. auto: Claude Code uses the small (Haiku) tier for background work:
  //    titles, summaries, file-path extraction, etc. That's cheap, latency-
  //    tolerant and a good fit for a local model.
  if (/haiku/i.test(requested)) {
    if (localHealthy) return { target: 'local', model: localModel, reason: 'auto: background (haiku tier)' };
    return { target: 'cloud', model: requested, reason: 'auto: local unavailable' };
  }

  return { target: 'cloud', model: requested, reason: 'auto: main model' };
}

/** In auto mode, a cloud rate/usage limit is a reason to try local instead. */
export function shouldFallBackToLocal({ status, mode, requested, localHealthy }) {
  return mode === 'auto' && localHealthy && !requested.startsWith(LOCAL_PREFIX) &&
    (status === 429 || status === 529);
}
