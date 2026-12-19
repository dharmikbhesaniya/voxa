import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createNative } from '../desktop/native.cjs';

const id = 'b123456789abcdef0123456789abcdef';
const b64 = (text) => Buffer.from(text).toString('base64');

function fixture(platform = 'win32') {
  const children = [],
    events = [];
  const bridge = createNative({
    platform,
    onEvent: (name) => events.push(name),
    launch(file, args, options) {
      const helper = Object.assign(new EventEmitter(), {
        file,
        args,
        options,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        received: [],
        say(message) {
          this.stdout.write(message + '\r\n');
        },
        respond(request, data) {
          this.say(request.split('\t')[0] + '\t' + data);
        },
        kill() {
          this.exitCode = 1;
          this.emit('exit');
        },
      });
      helper.stdin.on('data', (buf) => helper.received.push(buf.toString().slice(0, -1)));
      children.push(helper);
      return helper;
    },
  });
  return { children, events, bridge };
}

test('unavailable platform, malformed key and invalid token never invoke a helper', async () => {
  for (const [platform, key] of [
    ['linux', 'F8'],
    ['win32', 'F8\n'],
    ['win32', 'F1'],
    ['win32', 'F12'],
    ['win32', 'Alt+A'],
    ['win32', 'VolumeMute'],
    ['win32', 'VolumeUp\n'],
    ['win32', 'VolumeDown+Alt'],
  ]) {
    const { children, events, bridge } = fixture(platform);
    assert.equal(await bridge.start(key), false);
    assert.equal(children.length, 0);
    assert.deepEqual(events, ['unavailable']);
    assert.deepEqual(await bridge.target(), { id: '', app: '' });
    assert.equal(await bridge.paste('', 'text'), false);
    assert.equal(await bridge.selection(''), '');
  }
});

test('the helper receives only the configured shortcut, never dictation as process arguments', async () => {
  const { bridge, children, events } = fixture();
  const started = bridge.start();
  const [child] = children;
  assert.match(child.file, /VoxaBridge\.exe$/);
  assert.equal(child.options.shell, false);
  assert.deepEqual(child.args, ['F8']);
  child.say('down'); // not ready
  child.stdout.write('rea');
  child.say('dy');
  assert.equal(await started, true);
  child.say('hold-down');
  child.say('hold-up');
  child.say('down');
  child.say('up');
  child.say('cancel');
  bridge.setRecording(true);
  child.say('cancel');
  bridge.setRecording(false);
  child.say('cancel');
  assert.deepEqual(child.received, ['listen', 'idle']);
  assert.deepEqual(events, ['down', 'up', 'cancel']);
  bridge.stop();
  assert.equal(child.stdin.writableEnded, true);
  child.kill();
});

test('either volume button only emits hold events, including after rebind', async () => {
  const { children, events, bridge } = fixture();
  for (const key of ['VolumeUp', 'VolumeDown']) {
    const ready = bridge.start(key);
    const child = children.at(-1);
    assert.deepEqual(child.args, [key]);
    child.say('hold-down'); // not ready
    child.say('ready');
    assert.equal(await ready, true);
    child.say('down');
    child.say('up');
    child.say('hold-down');
    bridge.setRecording(true);
    child.say('cancel');
    bridge.setRecording(false);
    child.say('hold-up');
    assert.deepEqual(events.splice(0), ['hold-down', 'cancel', 'hold-up']);
  }
  bridge.stop();
  for (const child of children) {
    child.say('hold-down');
    child.kill();
  }
  assert.deepEqual(events, []);
});

test('clipboard-free insertion requests one Unicode dispatch and never falls back', async () => {
  const { bridge, children } = fixture();
  const ready = bridge.start('VolumeDown');
  const [child] = children;
  child.say('ready');
  await ready;
  const payload = 'नमस्ते 👏🏻';
  const insert = bridge.paste(id, payload, false);
  const [, action, deadline, token, text] = child.received[0].split('\t');
  assert.equal(action, 'type');
  assert.equal(token, id);
  assert.equal(text, b64(payload));
  assert.ok(Number(deadline) > Date.now());
  child.respond(child.received[0], '');
  assert.equal(await insert, false);
  for (const unsafe of ['a\r', 'a\n', 'a\t', '\x1b', '\x7f', '\u2028', '\u2029', 'a'.repeat(1025)]) {
    assert.equal(await bridge.paste(id, unsafe, false), false);
  }
  assert.equal(child.received.length, 1);
  const valid = bridge.paste(id, 'a'.repeat(1024), false);
  assert.equal(child.received[1].split('\t')[1], 'type');
  child.respond(child.received[1], 'ok');
  assert.equal(await valid, true);
  bridge.stop();
  child.kill();
});

test('explicit selections and UTF-8 paste remain single, correlated pipe messages', async () => {
  const { bridge, children } = fixture();
  const ready = bridge.start('F9');
  const [child] = children;
  child.say('ready');
  await ready;
  const destination = bridge.target();
  child.respond(child.received[0], id + '\t' + b64('Code'));
  assert.deepEqual(await destination, { id, app: 'Code' });
  const selection = bridge.selection(id);
  const payload = 'नमस्ते 👏🏻\r\n\t$HOME';
  assert.equal(await bridge.paste(id, payload), false);
  const paste = bridge.paste(id, payload, true);
  const sent = child.received[2].split('\t');
  assert.equal(sent.length, 5);
  assert.equal(sent[1], 'paste');
  assert.ok(Number(sent[2]) > Date.now());
  assert.equal(sent[3], id);
  assert.equal(sent[4], b64(payload));
  child.respond(child.received[2], 'ok');
  child.respond(child.received[1], b64('café'));
  assert.equal(await selection, 'café');
  assert.equal(await paste, true);
  for (const text of ['', null, 'a\0b', 'x'.repeat(262145)]) {
    assert.equal(await bridge.paste(id, text), false);
  }
  assert.equal(await bridge.paste(id + '\t', 'hello'), false);
  assert.equal(child.received.length, 3);
  bridge.stop();
  child.kill();
});

test('an interrupted or replaced helper fails closed and old messages are ignored', async () => {
  const { bridge, children, events } = fixture();
  const first = bridge.start();
  children[0].say('ready');
  await first;
  const paste = bridge.paste(id, 'discard');
  const second = bridge.start('F7');
  children[0].say('down');
  children[0].kill();
  children[1].say('ready');
  assert.equal(await second, true);
  assert.equal(await paste, false);
  assert.deepEqual(events, []);
  const target = bridge.target();
  children[1].kill();
  assert.deepEqual(await target, { id: '', app: '' });
  assert.deepEqual(events, ['unavailable']);
});

test('a conflicting shortcut or missing binary resolves the startup promise', async () => {
  const { bridge, children, events } = fixture();
  const first = bridge.start();
  children[0].say('failed');
  children[0].kill();
  assert.equal(await first, false);
  const second = bridge.start();
  children[1].emit('error', new Error('ENOENT'));
  children[1].kill();
  assert.equal(await second, false);
  assert.deepEqual(events, ['unavailable', 'unavailable']);
});

test('a broken stdout pipe fails pending requests without crashing or forwarding old events', async () => {
  const { bridge, children, events } = fixture();
  const ready = bridge.start();
  const [child] = children;
  child.say('ready');
  assert.equal(await ready, true);
  const selection = bridge.selection(id);
  assert.doesNotThrow(() => child.stdout.emit('error', new Error('pipe unavailable')));
  child.say('down');
  child.respond(child.received[0], b64('discard me'));
  child.kill();
  assert.equal(await selection, '');
  assert.deepEqual(events, ['unavailable']);
  assert.equal(await bridge.paste(id, 'no destination'), false);
});
