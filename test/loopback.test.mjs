import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createLoopbackRecorder } from '../desktop/meeting.cjs';

const pcm = (...samples) => Buffer.from(Float32Array.from(samples).buffer);

function helper() {
  const children = [];
  const levels = [];
  const errors = [];
  const recorder = createLoopbackRecorder({
    available: () => true,
    launch: () => {
      const child = Object.assign(new EventEmitter(), {
        pid: children.length + 100,
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        signals: [],
        kill(signal) {
          this.signals.push(signal);
          return true;
        },
        ready() {
          this.stderr.emit('data', Buffer.from('READY:48000\n'));
        },
      });
      children.push(child);
      return child;
    },
    onLevel: (level, id) => levels.push({ level, id }),
    onError: (error, id) => errors.push({ error, id }),
  });
  async function begin(id) {
    const pending = recorder.start(id);
    const child = children.at(-1);
    child.ready();
    assert.equal((await pending).started, true);
    return child;
  }
  return { recorder, children, levels, errors, begin };
}

test('old child audio, events and stale stops cannot reach a new call', async () => {
  const { recorder, errors, levels, begin, children } = helper();
  const old = await begin('a');
  old.stdout.emit('data', pcm(0.25));
  const closing = recorder.stop('a');
  assert.deepEqual(old.signals, ['SIGTERM']);
  assert.equal((await recorder.start('b')).started, false);
  assert.equal(children.length, 1);
  old.stdout.emit('data', pcm(0.75)); // Queued after stop.
  old.emit('exit', 0);
  assert.deepEqual((await closing).samples, Float32Array.of(0.25));

  const next = await begin('b');
  old.stdout.emit('data', pcm(0.25));
  old.stderr.emit('data', Buffer.from('ERROR:late\n'));
  old.emit('close', 0);
  old.emit('error', Error('late'));
  await recorder.stop('a');
  assert.deepEqual(next.signals, []);
  next.stdout.emit('data', pcm(0.5));
  const result = recorder.stop('b');
  assert.deepEqual(next.signals, ['SIGTERM']);
  next.emit('exit', 0);
  const ended = await result;
  assert.equal(ended.stopped, true);
  assert.deepEqual(ended.samples, Float32Array.of(0.5));
  assert.deepEqual(errors, []);
  assert.deepEqual(
    levels.map((item) => item.id),
    ['a', 'b'],
  );
});

test('readiness, error lines and PCM float boundaries can span pipe reads', async () => {
  const { recorder, children, errors } = helper();
  const start = recorder.start('a');
  const child = children[0];
  child.stderr.emit('data', Buffer.from('Setup\nREA'));
  const marker = Symbol();
  assert.equal(await Promise.race([start, Promise.resolve(marker)]), marker);
  child.stderr.emit('data', Buffer.from('DY:44100\n'));
  assert.ok((await start).started);
  const audio = pcm(0.25, -0.75);
  for (const [from, to] of [
    [0, 1],
    [1, 5],
    [5, 8],
  ])
    child.stdout.emit('data', audio.subarray(from, to));
  child.stderr.emit('data', Buffer.from('ERROR:device'));
  child.stderr.emit('data', Buffer.from(' lost\n'));
  assert.deepEqual(child.signals, ['SIGTERM']);
  child.emit('close', 2);
  const result = await recorder.stop('a');
  assert.deepEqual(result.samples, Float32Array.of(0.25, -0.75));
  assert.equal(result.error, 'device lost');
  assert.deepEqual(errors, [{ error: 'device lost', id: 'a' }]);
});

test('stop during startup ignores late ready and waits for helper termination', async () => {
  const { recorder, children, errors } = helper();
  const pending = recorder.start('a');
  const child = children[0];
  child.stdout.emit('data', pcm(0.25));
  const stopping = recorder.stop('a');
  child.ready();
  assert.deepEqual(child.signals, ['SIGTERM']);
  const marker = Symbol();
  assert.equal(await Promise.race([stopping, Promise.resolve(marker)]), marker);
  child.emit('exit', 0);
  assert.equal((await pending).started, false);
  const cancel = await stopping;
  assert.equal(cancel.samples.length, 0);
  assert.equal(cancel.stopped, true);
  assert.deepEqual(errors, []);
});

test('spawn and startup failures leave no active recorder and no unhandled pipe errors', async () => {
  const unavailable = createLoopbackRecorder({ available: () => false });
  assert.equal((await unavailable.start('a')).started, false);
  const cannotLaunch = createLoopbackRecorder({
    available: () => true,
    launch: () => {
      throw Error('unavailable');
    },
  });
  assert.equal((await cannotLaunch.start('a')).error, 'unavailable');
  const { recorder, children, begin } = helper();
  const missing = recorder.start('b');
  children[0].pid = undefined;
  children[0].emit('error', Error('missing'));
  assert.equal((await missing).error, 'missing');
  const denied = recorder.start('c');
  children[1].stderr.emit('data', Buffer.from('ERROR:permission denied\n'));
  children[1].emit('exit', 2);
  assert.equal((await denied).error, 'permission denied');
  const ready = await begin('d');
  ready.stdout.emit('error', Error('disconnected'));
  ready.emit('exit', 1);
  assert.equal((await recorder.stop('d')).error, 'disconnected');
});

test('unexpected exit reports the matching id and retained audio can only be claimed once', async () => {
  const { recorder, errors, begin } = helper();
  const child = await begin('a');
  child.stdout.emit('data', pcm(0.25));
  child.emit('exit', 1);
  child.emit('close', 1);
  const [result, again] = await Promise.all([recorder.stop('a'), recorder.stop('a')]);
  assert.match(result.error, /unexpectedly/);
  assert.deepEqual(errors, [{ id: 'a', error: result.error }]);
  assert.deepEqual(result.samples, Float32Array.of(0.25));
  assert.equal(again.samples.length, 0);
  assert.deepEqual(child.signals, []);
});

test('forced stop drops buffered samples and overrides any pending claim', async () => {
  const { recorder, begin } = helper();
  const child = await begin('a');
  child.stdout.emit('data', pcm(0.25));
  const pending = recorder.stop('a');
  const forced = recorder.stop();
  child.emit('close', 0);
  assert.equal((await forced).samples.length, 0);
  assert.equal((await pending).samples.length, 0);
  assert.deepEqual(child.signals, ['SIGTERM']);
});

test('a stuck child is escalated and a missing exit never authorizes another capture', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { recorder, begin } = helper();
  const child = await begin('a');
  const stopping = recorder.stop('a');
  t.mock.timers.tick(1500);
  assert.deepEqual(child.signals, ['SIGTERM', 'SIGKILL']);
  t.mock.timers.tick(1500);
  const result = await stopping;
  assert.equal(result.stopped, false);
  assert.match(result.error, /Quit Voxa/);
  assert.equal((await recorder.start('b')).started, false);
  child.emit('exit', null, 'SIGKILL');
  const next = await begin('b');
  const done = recorder.stop('b');
  next.emit('exit', 0);
  assert.equal((await done).stopped, true);
});

test('a startup timeout is never reported as successful recording', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { recorder, children } = helper();
  const starting = recorder.start('a');
  const child = children[0];
  t.mock.timers.tick(30000);
  assert.deepEqual(child.signals, ['SIGTERM']);
  child.emit('exit', 0);
  const result = await starting;
  assert.equal(result.started, false);
  assert.equal(result.stopped, true);
  assert.match(result.error, /permission/);
});
