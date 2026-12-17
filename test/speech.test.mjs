import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSpeech } from '../desktop/speech.cjs';
import {
  splitSpeech,
  validFile,
  download,
  repeatingTail,
  splitOverflow,
} from '../desktop/inference.cjs';
import { readWav, measure } from '../scripts/benchmark.mjs';

const rate = 16000;
const tone = (seconds) =>
  Float32Array.from({ length: seconds * rate }, (_, i) => 0.25 * Math.sin(0.1 * i));
const sha256 = (contents) => createHash('sha256').update(contents).digest('hex');

test('decoder loops exclude prompts and allow ordinary intentional repetition', () => {
  const repeated = Array(12).fill([42n, 7n]).flat();
  assert.equal(repeatingTail([3n, ...repeated]), true);
  assert.equal(repeatingTail(repeated, 4), false);
  assert.equal(repeatingTail([42n, 7n, 42n, 7n, 42n, 7n]), false);
  assert.equal(repeatingTail([...repeated, 101n]), false);
  assert.equal(repeatingTail(Array(26).fill(555)), true);
  assert.equal(repeatingTail(Array(5).fill([1, 2, 3, 4, 5, 6, 7]).flat()), true);
});

async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), 'voxa-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('speech gate rejects silence, constant bias, a single click and invalid values', () => {
  const samples = new Float32Array(rate);
  assert.deepEqual(splitSpeech(samples), []);
  samples.fill(0.2);
  assert.deepEqual(splitSpeech(samples), []);
  samples[500] = 0.9;
  assert.deepEqual(splitSpeech(samples), []);
  for (const x of [Number.NaN, Infinity, -1.4]) {
    samples[30] = x;
    assert.throws(() => splitSpeech(samples), /Invalid audio/);
  }
});

test('the gate leaves 240 ms around speech and splits long continuous input without gaps', () => {
  const padded = new Float32Array(rate * 3);
  padded.set(tone(1), rate);
  const [chunk] = splitSpeech(padded);
  assert.equal(chunk.length, 1.48 * rate);
  assert.equal(chunk.byteOffset, 0.76 * rate * Float32Array.BYTES_PER_ELEMENT);
  const continuous = tone(61);
  const parts = splitSpeech(continuous);
  assert.equal(parts.length, 3);
  let offset = 0;
  for (const part of parts) {
    assert.ok(part.length <= rate * 30);
    assert.equal(part.buffer, continuous.buffer);
    assert.equal(part.byteOffset, offset);
    offset += part.byteLength;
  }
  assert.equal(offset, continuous.byteLength);
});

test('offline inference never starts a download even with a missing cache', async (t) => {
  const dir = await sandbox(t);
  const status = [];
  const engine = createSpeech(dir, (event) => status.push(event.message));
  t.after(() => engine.close());
  await assert.rejects(engine.load('tiny'), /missing or incomplete/);
  await assert.rejects(engine.load('tiny', 'true'), /missing or incomplete/);
  await assert.rejects(
    engine.transcribe(tone(1), { model: 'base', allowDownload: true }),
    /missing or incomplete/,
  );
  assert.equal(await engine.transcribe(new Float32Array(rate)), '');
  assert.deepEqual(status, Array(3).fill('Checking local model'));
  assert.deepEqual(await readdir(dir), []);
  assert.equal(process.env.ORT_DISABLE_TELEMETRY, '1');
});

test('cancellation rejects once and does not corrupt the next request or caller audio', async (t) => {
  const engine = createSpeech(await sandbox(t));
  t.after(() => engine.close());
  const input = tone(1);
  const first = engine.transcribe(input);
  const busy = assert.rejects(engine.load('base'), /finish the current/);
  engine.cancel();
  await assert.rejects(first, { name: 'AbortError' });
  await busy;
  assert.equal(await engine.transcribe(new Float32Array(rate)), '');
  assert.deepEqual(input, tone(1));
  const next = engine.load('tiny');
  engine.close();
  await assert.rejects(next, { name: 'AbortError' });
  await assert.rejects(engine.load('base'), /closed/);
});

test('the speech API validates model, samples, language, prompts and Turbo translation', async (t) => {
  const engine = createSpeech(await sandbox(t));
  t.after(() => engine.close());
  await assert.rejects(engine.load('../outside', true), /supported Whisper/);
  await assert.rejects(engine.transcribe([0]), /16 kHz/);
  await assert.rejects(engine.transcribe(tone(1), { language: 'en-US' }), /language code/);
  await assert.rejects(engine.transcribe(tone(1), { prompt: {} }), /spelling hints/);
  await assert.rejects(
    engine.transcribe(tone(1), { model: 'turbo', translate: true }),
    /English translation/,
  );
});

test('a cached asset must match both the pinned size and SHA-256 digest', async (t) => {
  const path = join(await sandbox(t), 'model');
  const signal = new AbortController().signal;
  const hash = sha256('test');
  assert.equal(await validFile(path, 4, hash, signal), false);
  await writeFile(path, 'test');
  assert.equal(await validFile(path, 4, hash, signal), true);
  assert.equal(await validFile(path, 3, hash, signal), false);
  assert.equal(await validFile(path, 5, hash, signal), false);
  await writeFile(path, 'junk');
  assert.equal(await validFile(path, 4, hash, signal), false);
});

test('downloads only replace files after verification, without leftover partial files', async (t) => {
  const dir = await sandbox(t);
  const path = join(dir, 'asset');
  const url = 'https://example.invalid/fixture';
  const controller = new AbortController();
  const progress = [];
  const receive = () =>
    download(path, url, 4, sha256('test'), controller.signal, (n) => progress.push(n));
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('test'));
  await receive();
  assert.deepEqual(progress, [4]);
  assert.equal(mock.mock.calls[0].arguments[1].credentials, 'omit');
  for (const body of ['junk', 'tes', 'large']) {
    mock.mock.mockImplementation(async () => new Response(body));
    await assert.rejects(receive(), /integrity|expected size/);
    assert.deepEqual(await readdir(dir), ['asset']);
    assert.equal(await readFile(path, 'utf8'), 'test');
  }
  mock.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  await assert.rejects(receive(), /HTTP 503/);
  mock.mock.mockImplementation(async () => {
    controller.abort();
    return new Response('test');
  });
  await assert.rejects(receive(), { name: 'AbortError' });
  assert.deepEqual(await readdir(dir), ['asset']);
});

test('the benchmark reads mono PCM, handles padding and rejects truncated and stereo WAV', () => {
  const wav = Buffer.alloc(58);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEJUNK', 8);
  wav.writeUInt32LE(1, 16); // one byte + one pad byte
  wav.write('fmt ', 22);
  wav.writeUInt32LE(16, 26);
  wav.writeUInt16LE(1, 30);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt32LE(rate, 34);
  wav.writeUInt16LE(16, 44);
  wav.write('data', 46);
  wav.writeUInt32LE(4, 50);
  wav.writeInt16LE(-32768, 54);
  wav.writeInt16LE(16384, 56);
  assert.deepEqual(readWav(wav), Float32Array.of(-1, 0.5));
  assert.throws(() => readWav(wav.subarray(0, 57)), /Truncated/);
  wav.writeUInt16LE(2, 32);
  assert.throws(() => readWav(wav), /mono/);
});

test('word errors count substitutions, deletions and insertions across Unicode scripts', () => {
  assert.equal(measure('Hello, IT’S café!', "hello it's cafe\u0301").errors, 0);
  assert.equal(measure('नमस्ते दुनिया', 'नमस्ते भारत', 'hi').errors, 1);
  assert.deepEqual(measure('one two three', 'one 2 three four'), {
    errors: 2,
    referenceWords: 3,
    wordErrorRate: 2 / 3,
  });
  assert.equal(measure('one two', '').wordErrorRate, 1);
  assert.throws(() => measure('...', 'hello'), /contain words/);
});

test('a full decoder window can be retried at a nearby pause without losing samples', () => {
  const audio = tone(12);
  const pause = 6 * rate + 3200;
  audio.fill(0, pause, pause + 320);
  const [left, right] = splitOverflow(audio);
  assert.equal(left.length, pause + 160);
  assert.equal(left.length + right.length, audio.length);
  assert.equal(right.byteOffset, left.byteLength);
  assert.throws(() => splitOverflow(tone(7)), /Incomplete transcript/);
});
