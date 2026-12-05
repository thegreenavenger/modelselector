import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, shouldFallBackToLocal } from '../src/router.js';
import { forLocal, forCloud } from '../src/sanitize.js';

const base = { mode: 'auto', localModel: 'qwen3-coder:30b', localHealthy: true };

test('local: prefix always routes local with the named model', () => {
  assert.deepEqual(
    decide({ ...base, mode: 'cloud', localHealthy: false, body: { model: 'local:llama3.2:3b' } }),
    { target: 'local', model: 'llama3.2:3b', reason: 'model prefix' });
});

test('bare local: prefix uses the default local model', () => {
  assert.equal(decide({ ...base, body: { model: 'local:' } }).model, 'qwen3-coder:30b');
});

test('auto sends haiku-tier background requests local, main model to cloud', () => {
  assert.equal(decide({ ...base, body: { model: 'claude-haiku-5-5' } }).target, 'local');
  assert.equal(decide({ ...base, body: { model: 'claude-opus-5-5' } }).target, 'cloud');
});

test('auto keeps background requests on cloud when local is down', () => {
  assert.equal(decide({ ...base, localHealthy: false, body: { model: 'claude-haiku-5-5' } }).target, 'cloud');
});

test('manual modes override auto rules', () => {
  assert.equal(decide({ ...base, mode: 'local', body: { model: 'claude-opus-5-5' } }).target, 'local');
  assert.equal(decide({ ...base, mode: 'cloud', body: { model: 'claude-haiku-5-5' } }).target, 'cloud');
});

test('falls back to local on cloud rate/usage limits, only in auto', () => {
  const p = { mode: 'auto', requested: 'claude-opus-5-5', localHealthy: true };
  assert.equal(shouldFallBackToLocal({ ...p, status: 429 }), true);
  assert.equal(shouldFallBackToLocal({ ...p, status: 529 }), true);
  assert.equal(shouldFallBackToLocal({ ...p, status: 400 }), false);
  assert.equal(shouldFallBackToLocal({ ...p, status: 429, mode: 'cloud' }), false);
  assert.equal(shouldFallBackToLocal({ ...p, status: 429, localHealthy: false }), false);
});

test('forLocal strips cloud-only fields and caps max_tokens', () => {
  const out = forLocal({ model: 'x', max_tokens: 128000, metadata: { user_id: 'u' }, thinking: {}, messages: [] }, 'qwen', 8192);
  assert.deepEqual(out, { model: 'qwen', max_tokens: 8192, messages: [] });
});

test('forCloud drops unsigned (local) thinking blocks, keeps signed ones', () => {
  const body = {
    messages: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'local' }, { type: 'text', text: 'hello' }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'claude', signature: 'sig' }] },
    ],
  };
  const out = forCloud(body);
  assert.deepEqual(out.messages[1].content, [{ type: 'text', text: 'hello' }]);
  assert.equal(out.messages[2].content[0].signature, 'sig');
});

test('forCloud returns null when nothing changes (forward original bytes)', () => {
  assert.equal(forCloud({ messages: [{ role: 'user', content: 'hi' }] }), null);
});
