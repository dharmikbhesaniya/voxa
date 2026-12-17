import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { record, decodeFile, microphones } from '../src/audio.mjs';

function mockGlobal(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else delete globalThis[name];
  });
}

function fakeMicrophone(t) {
  const track = Object.assign(new EventTarget(), {
    stop: t.mock.fn(),
    readyState: 'live',
  });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const mediaDevices = {
    getUserMedia: t.mock.fn(async () => stream),
    enumerateDevices: async () => [
      { kind: 'audioinput', deviceId: 'one', label: 'My mic' },
      { kind: 'audiooutput', deviceId: 'two', label: 'Headphones' },
      { kind: 'audioinput', deviceId: '' },
    ],
  };
  const close = t.mock.fn(async () => {});
  const port = {
    postMessage() {
      queueMicrotask(() => port.onmessage({ data: null }));
    },
    close: t.mock.fn(),
  };
  mockGlobal(t, 'navigator', { mediaDevices });
  mockGlobal(
    t,
    'AudioContext',
    class {
      sampleRate = 16000;
      close = close;
      resume() {}
      audioWorklet = { addModule() {} };
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
    },
  );
  mockGlobal(
    t,
    'AudioWorkletNode',
    class {
      port = port;
      connect() {}
      disconnect() {}
    },
  );
  return {
    track,
    stream,
    close,
    port,
    mediaDevices,
    frame: (samples) => port.onmessage({ data: Float32Array.from(samples) }),
  };
}

test('enumeration does not ask for permission or select an output device', async (t) => {
  const { mediaDevices } = fakeMicrophone(t);
  assert.deepEqual(await microphones(), [{ id: 'one', label: 'My mic' }]);
  assert.equal(mediaDevices.getUserMedia.mock.callCount(), 0);
});

test('a stopped capture returns buffered samples including its final frame just once', async (t) => {
  const { track, close, mediaDevices, frame, port } = fakeMicrophone(t);
  const levels = [];
  const session = await record({ deviceId: 'one', onLevel: (level) => levels.push(level) });
  assert.equal(mediaDevices.getUserMedia.mock.calls[0].arguments[0].audio.deviceId.exact, 'one');
  frame([1, -1]);
  const first = session.stop();
  frame([0.5]);
  assert.equal(first, session.stop());
  assert.deepEqual(await first, Float32Array.of(1, -1, 0.5));
  assert.deepEqual(levels, [1]);
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);
  assert.equal(port.close.mock.callCount(), 1);
});

test('an aborted permission request closes even late microphone grants', async (t) => {
  const { track, stream, mediaDevices } = fakeMicrophone(t);
  const permission = Promise.withResolvers();
  mediaDevices.getUserMedia = () => permission.promise;
  const signal = new AbortController();
  const pending = record({ signal: signal.signal });
  signal.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  permission.resolve(stream);
  await permission.promise;
  assert.equal(track.stop.mock.callCount(), 1);
});

test('time limit truncates the last block and allows retrieval', async (t) => {
  const { frame, track } = fakeMicrophone(t);
  const onLimit = t.mock.fn();
  const session = await record({ maxSeconds: 0.25, onLimit });
  frame(new Float32Array(4500).fill(0.5));
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(onLimit.mock.callCount(), 1);
  assert.equal((await session.stop()).length, 4000);
});

test('device loss notifies the caller and discards partial samples', async (t) => {
  const { track, frame, close } = fakeMicrophone(t);
  const onError = t.mock.fn();
  const session = await record({ onError });
  frame([0.5]);
  track.dispatchEvent(new Event('ended'));
  await assert.rejects(session.stop(), /disconnected/);
  assert.equal(onError.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);
});

test('cancel and silence always release hardware and cannot deliver text', async (t) => {
  const { track, frame } = fakeMicrophone(t);
  const cancelled = await record();
  frame([0.5]);
  cancelled.cancel();
  await assert.rejects(cancelled.stop(), { name: 'AbortError' });
  const quiet = await record();
  frame([0, 0]);
  await assert.rejects(quiet.stop(), /No sound/);
  assert.equal(track.stop.mock.callCount(), 2);
});

test('microphone denial gives actionable feedback', async (t) => {
  const { mediaDevices } = fakeMicrophone(t);
  mediaDevices.getUserMedia = async () => {
    throw new DOMException('permission refused', 'NotAllowedError');
  };
  await assert.rejects(record(), /Allow microphone/);
});

test('file import requests 16 kHz, mixes stereo and rejects excess duration', async (t) => {
  let length = 3;
  mockGlobal(
    t,
    'OfflineAudioContext',
    class {
      constructor(channels, size, rate) {
        assert.equal(rate, 16000);
      }
      async decodeAudioData() {
        return {
          length,
          numberOfChannels: 2,
          getChannelData: (i) => (i ? [0, 0.5, 1] : [1, -0.5, 0.5]),
        };
      }
    },
  );
  const file = new Blob(['mock']);
  assert.deepEqual(await decodeFile(file), Float32Array.of(0.5, 0, 0.75));
  length = 16000 * 1200 + 1;
  await assert.rejects(decodeFile(file), /20 minutes/);
  await assert.rejects(decodeFile({ size: 300 * 1024 * 1024 }), /256 MB/);
});

test('worklet packets preserve every sample across render blocks and stop', async () => {
  const source = await readFile(new URL('../src/processor.js', import.meta.url), 'utf8');
  const frames = [];
  let Capture;
  runInNewContext(source, {
    AudioWorkletProcessor: class {
      port = { postMessage: (chunk) => frames.push(chunk) };
    },
    registerProcessor(name, processor) {
      Capture = processor;
    },
  });
  const processor = new Capture();
  const samples = Float32Array.from({ length: 1920 }, (_, i) => i);
  for (let i = 0; i < samples.length; i += 128) {
    assert.equal(processor.process([[samples.subarray(i, i + 128)]]), true);
  }
  processor.port.onmessage();
  assert.equal(frames.pop(), null);
  assert.equal(processor.process([]), false);
  assert.deepEqual(
    frames.map((x) => x.length),
    [800, 800, 320],
  );
  assert.deepEqual(
    frames.flatMap((x) => [...x]),
    [...samples],
  );
});
