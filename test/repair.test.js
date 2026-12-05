import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairToolCalls, toSSE } from '../src/repair.js';
import { normalizeConversation } from '../src/sanitize.js';

const tools = [
  { name: 'Write', input_schema: { properties: { file_path: { type: 'string' }, content: { type: 'string' } } } },
  { name: 'Read', input_schema: { properties: { file_path: { type: 'string' }, limit: { type: 'integer' } } } },
];

// Verbatim shape of a real qwen3-coder:30b failure (opening <tool_call> missing).
const textToolCall = 'I\'ll create the file.\n\n<function=Write>\n<parameter=file_path>\n/tmp/hello.py\n</parameter>\n<parameter=content>\nprint("Hello, World!")\n</parameter>\n</function>\n</tool_call>';

test('repairs a tool call written as text into a tool_use block', () => {
  const out = repairToolCalls({ content: [{ type: 'text', text: textToolCall }], stop_reason: 'end_turn' }, tools);
  assert.equal(out.stop_reason, 'tool_use');
  assert.deepEqual(out.content[0], { type: 'text', text: 'I\'ll create the file.' });
  assert.equal(out.content[1].type, 'tool_use');
  assert.equal(out.content[1].name, 'Write');
  assert.deepEqual(out.content[1].input, { file_path: '/tmp/hello.py', content: 'print("Hello, World!")' });
});

test('coerces non-string parameters using the tool schema', () => {
  const text = '<tool_call>\n<function=Read>\n<parameter=file_path>\na.py\n</parameter>\n<parameter=limit>\n20\n</parameter>\n</function>\n</tool_call>';
  const out = repairToolCalls({ content: [{ type: 'text', text }] }, tools);
  assert.deepEqual(out.content, [{ ...out.content[0], input: { file_path: 'a.py', limit: 20 } }]);
});

test('leaves unknown function names and normal text alone', () => {
  const msg = { content: [{ type: 'text', text: 'Syntax is <function=Nope></function>' }] };
  assert.equal(repairToolCalls(msg, tools), msg);
  const plain = { content: [{ type: 'text', text: 'hello' }] };
  assert.equal(repairToolCalls(plain, tools), plain);
});

test('toSSE emits a well-formed Anthropic event stream', () => {
  const sse = toSSE({
    id: 'm1', type: 'message', role: 'assistant', model: 'qwen', stop_reason: 'tool_use',
    usage: { input_tokens: 5, output_tokens: 7 },
    content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 't1', name: 'Write', input: { a: 1 } }],
  });
  const events = sse.trim().split('\n\n').map((e) => JSON.parse(e.split('\ndata: ')[1]));
  assert.deepEqual(events.map((e) => e.type), [
    'message_start',
    'content_block_start', 'content_block_delta', 'content_block_stop',
    'content_block_start', 'content_block_delta', 'content_block_stop',
    'message_delta', 'message_stop',
  ]);
  assert.equal(events[5].delta.partial_json, '{"a":1}');
  assert.equal(events[7].delta.stop_reason, 'tool_use');
});

test('normalizeConversation hoists system messages and tool_addition blocks', () => {
  const out = normalizeConversation({
    system: [{ type: 'text', text: 'base' }],
    tools: [{ name: 'Bash' }, { type: 'web_search_20250305', name: 'web_search' }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'system', content: [
        { type: 'text', text: 'more instructions' },
        { type: 'tool_addition', tool: { type: 'tool_definition', definition: { name: 'mcp_x', description: 'd', input_schema: {} } } },
      ] },
      { role: 'user', content: 'again' },
    ],
  });
  assert.deepEqual(out.system.map((s) => s.text), ['base', 'more instructions']);
  assert.deepEqual(out.tools.map((t) => t.name), ['Bash', 'mcp_x']); // server tool dropped
  assert.deepEqual(out.messages, [{ role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'text', text: 'again' }] }]);
});
