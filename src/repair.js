// Fix-ups for local model responses, and conversion back to the streaming
// format Claude Code expects.

/**
 * Qwen3-Coder (and similar models) sometimes write a tool call as plain text,
 * typically after a sentence of prose and without the opening <tool_call> tag,
 * so the local server's parser misses it:
 *
 *   I'll create the file.
 *   <function=Write>
 *   <parameter=file_path>
 *   /tmp/hello.py
 *   </parameter>
 *   </function>
 *   </tool_call>
 *
 * Convert those into real tool_use blocks. Only names of tools offered in the
 * request are converted, so a model *explaining* the syntax is left alone.
 * Returns the message unchanged if there is nothing to repair.
 */
export function repairToolCalls(message, tools = []) {
  const schemas = new Map(tools.map((t) => [t.name, t.input_schema?.properties ?? {}]));
  const FN = /<function=([^>\s]+)>([\s\S]*?)<\/function>/g;
  const PARAM = /<parameter=([^>\s]+)>([\s\S]*?)<\/parameter>/g;
  let repaired = false;
  const content = [];

  for (const block of message.content ?? []) {
    if (block.type !== 'text' || !block.text.includes('<function=')) { content.push(block); continue; }
    const calls = [];
    const text = block.text.replace(FN, (whole, name, body) => {
      if (!schemas.has(name)) return whole;
      const props = schemas.get(name);
      const input = {};
      for (const [, key, raw] of body.matchAll(PARAM)) input[key] = coerce(raw.replace(/^\n/, '').replace(/\n$/, ''), props[key]);
      calls.push({ type: 'tool_use', id: `toolu_local_${Math.random().toString(36).slice(2, 14)}`, name, input });
      return '';
    });
    if (!calls.length) { content.push(block); continue; }
    repaired = true;
    const leftover = text.replace(/<\/?tool_call>/g, '').trim();
    if (leftover) content.push({ type: 'text', text: leftover });
    content.push(...calls);
  }

  if (!repaired) return message;
  return { ...message, content, stop_reason: 'tool_use' };
}

// Parameters arrive as text; give them the type the tool's schema asks for.
function coerce(raw, schema = {}) {
  if (schema.type === 'string' || schema.type === undefined) return raw;
  try { return JSON.parse(raw); } catch { return raw; }
}

/**
 * Render a complete (non-streamed) Messages API response as the server-sent
 * event stream Claude Code asked for.
 */
export function toSSE(message) {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const { content = [], usage = {}, stop_reason, stop_sequence = null, ...meta } = message;
  let out = ev('message_start', { message: { ...meta, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 0 } } });

  content.forEach((block, index) => {
    if (block.type === 'text') {
      out += ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
      out += ev('content_block_delta', { index, delta: { type: 'text_delta', text: block.text } });
    } else if (block.type === 'thinking') {
      out += ev('content_block_start', { index, content_block: { type: 'thinking', thinking: '' } });
      out += ev('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: block.thinking } });
    } else if (block.type === 'tool_use') {
      out += ev('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } });
      out += ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input ?? {}) } });
    } else {
      out += ev('content_block_start', { index, content_block: block });
    }
    out += ev('content_block_stop', { index });
  });

  out += ev('message_delta', { delta: { stop_reason, stop_sequence }, usage: { output_tokens: usage.output_tokens ?? 0 } });
  out += ev('message_stop', {});
  return out;
}
