import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import http from 'node:http';
import { createRewriter } from '../desktop/rewrite.cjs';

const model = 'qwen3:4b';
const details = { format: 'gguf' };
const local = { name: model, details };
const info = {
  details,
  model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 },
  capabilities: ['completion'],
};
const answer = { message: { content: '  Revised text.  ' }, done: true };
const input = {
  model,
  text: 'private text',
  instruction: 'Summarize the document',
  context: 'Team meeting',
};
const defaults = { '/api/tags': { models: [local] }, '/api/show': info, '/api/chat': answer };

// Exercise HTTP configuration without opening a socket or relying on an installed daemon.
function mockOllama(t, overrides = {}, status = 200) {
  const calls = [];
  t.mock.method(http, 'request', (options, receive) => {
    const req = new EventEmitter();
    req.end = (body) => {
      calls.push({ options, body: body ? JSON.parse(body.toString()) : null });
      const result = { ...defaults, ...overrides }[options.path];
      if (result === undefined) {
        options.signal.addEventListener('abort', () => req.emit('error', new Error('aborted')));
        return;
      }
      const res = Readable.from([Buffer.from(JSON.stringify(result))]);
      res.statusCode = status;
      res.headers = { location: 'https://example.org' };
      receive(res);
    };
    return req;
  });
  return calls;
}

test('only explicitly chosen instructions and context go to a verified local model', async (t) => {
  const calls = mockOllama(t);
  assert.equal(await createRewriter().run(input), 'Revised text.');
  assert.deepEqual(
    calls.map((c) => c.options.path),
    ['/api/tags', '/api/show', '/api/chat'],
  );
  for (const { options } of calls) {
    assert.equal(options.hostname, '127.0.0.1');
    assert.equal(options.port, 11434);
    assert.equal(options.agent, false);
  }
  assert.deepEqual(calls[1].body, { model });
  assert.match(calls[2].body.messages[0].content, /Summarize the document/);
  assert.deepEqual(JSON.parse(calls[2].body.messages[1].content), {
    document: input.text,
    context: input.context,
  });
  assert.equal(calls[2].body.stream, false);
});

test('remote tags and aliases, invalid names and noninstalled models cannot receive text', async (t) => {
  const calls = mockOllama(t, {
    '/api/tags': {
      models: [
        local,
        { ...local, name: 'gpt-oss:120b-cloud' },
        { ...local, name: 'hidden', remote_host: 'remote' },
        { ...local, name: 'wrapped', model: 'remote:cloud' },
        { ...local, name: '../alias' },
      ],
    },
  });
  const api = createRewriter();
  assert.deepEqual(await api.models(), [model]);
  for (const name of [
    'gpt-oss:120b-cloud',
    'hidden',
    'wrapped',
    '../alias',
    'unavailable',
    'https://example.org',
    'name\n',
  ]) {
    await assert.rejects(api.run({ ...input, model: name }), /local Ollama text model/);
  }
  assert.ok(calls.every((c) => c.options.path === '/api/tags'));
});

test('remote metadata in show stops local-looking aliases before sending a document', async (t) => {
  const calls = mockOllama(t, { '/api/show': { ...info, remote_model: 'hosted' } });
  await assert.rejects(createRewriter().run(input), /Remote/);
  assert.equal(calls.length, 2);
});

test('HTTP redirects are refused without contacting the destination', async (t) => {
  const calls = mockOllama(t, {}, 302);
  await assert.rejects(createRewriter().run(input), /declined/);
  assert.equal(calls.length, 1);
});

test('incomplete output never replaces the user selection', async (t) => {
  mockOllama(t, { '/api/chat': { ...answer, done_reason: 'length' } });
  await assert.rejects(createRewriter().run(input), /did not finish/);
});

test('cancel and timeouts stop pending jobs and release the busy lock', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  mockOllama(t, { '/api/tags': undefined });
  const api = createRewriter();
  const pending = api.run(input);
  await assert.rejects(api.run(input), /current rewrite/);
  api.cancel();
  await assert.rejects(pending, /cancelled/);
  const again = api.run(input);
  t.mock.timers.tick(180001);
  await assert.rejects(again, /timed out/);
});

test('overlong selections and embedding-only models stop before chat', async (t) => {
  const metadata = { ...info, capabilities: ['embedding'] };
  const calls = mockOllama(t, { '/api/show': metadata });
  const api = createRewriter();
  await assert.rejects(api.run(input), /text generation/);
  metadata.capabilities = ['completion'];
  await assert.rejects(api.run({ ...input, text: 'a'.repeat(32768) }), /shorter section/);
  assert.equal(
    calls.some((c) => c.options.path === '/api/chat'),
    false,
  );
});

test('invalid writing instructions and empty documents trigger no network activity', async (t) => {
  const calls = mockOllama(t);
  const api = createRewriter();
  await assert.rejects(api.run({ ...input, instruction: '  ' }), /instruction/);
  await assert.rejects(api.run({ ...input, text: '' }), /text/);
  await assert.rejects(api.run({ ...input, context: {} }), /context/);
  assert.deepEqual(calls, []);
});
