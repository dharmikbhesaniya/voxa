import test from 'node:test';
import assert from 'node:assert/strict';
import { splitSpeech, splitSpeechWithMeta, splitOverflowSegment } from '../desktop/inference.cjs';

const rate = 16_000;
const frame = 320;
const maxWindow = 30 * rate;

function voice(length, amplitude = 0.125) {
  // Equal energy across frames makes the 28-second boundary deterministic.
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) samples[i] = i % 2 ? amplitude : -amplitude;
  return samples;
}

function checkCoverage(samples, segments, start = 0, end = samples.length) {
  let cursor = start;
  for (const { audio, startMs, endMs } of segments) {
    assert.ok(audio.length > 0 && audio.length <= maxWindow);
    assert.equal(audio.buffer, samples.buffer);
    assert.equal(audio.byteOffset, samples.byteOffset + cursor * Float32Array.BYTES_PER_ELEMENT);
    assert.equal(startMs, cursor / 16);
    cursor += audio.length;
    assert.equal(endMs, cursor / 16);
  }
  assert.equal(cursor, end);
}

test('continuous dictation covers each sample once including every partial final frame', () => {
  const audio = voice(90 * rate + frame + 7);
  for (const seconds of [30, 58, 90]) {
    for (const tail of [-1, 0, 1, 79, frame - 1]) {
      // Deliberately offset the underlying buffer to check recording-relative times.
      const samples = audio.subarray(7, 7 + seconds * rate + tail);
      const segments = splitSpeechWithMeta(samples);
      checkCoverage(samples, segments);
      assert.ok(segments.every((s) => s.gapBeforeMs === 0));
      if (seconds === 58 && tail === 0) {
        assert.deepEqual(
          segments.map((s) => s.audio.length),
          [28 * rate, maxWindow],
        );
      }
    }
  }
});

test('outer padding counts toward the decoder limit and cannot duplicate inner samples', () => {
  const padding = 12 * frame;
  const samples = new Float32Array(32 * rate);
  samples.set(voice(30 * rate), rate);
  const segments = splitSpeechWithMeta(samples);
  checkCoverage(samples, segments, rate - padding, 31 * rate + padding);
  const raw = splitSpeech(samples);
  assert.deepEqual(
    raw.map((audio) => [audio.byteOffset, audio.length]),
    segments.map(({ audio }) => [audio.byteOffset, audio.length]),
  );
});

test('a long pause is measured before padding and attributed only to the next speech onset', () => {
  const samples = new Float32Array(64 * rate);
  const second = 6 * rate;
  samples.set(voice(2 * rate), rate);
  samples.set(voice(58 * rate), second);
  const [first, ...rest] = splitSpeechWithMeta(samples);
  const padding = 12 * frame;
  checkCoverage(samples, [first], rate - padding, 3 * rate + padding);
  checkCoverage(samples, rest, second - padding);
  assert.equal(first.gapBeforeMs, 0);
  assert.equal(rest[0].gapBeforeMs, 3000);
  assert.ok(rest.length > 1 && rest.slice(1).every((s) => s.gapBeforeMs === 0));
});

test('a quiet internal boundary preserves the surrounding speech and the final partial frame', () => {
  const samples = voice(45 * rate + 37);
  const pause = 24 * rate;
  samples.fill(0, pause, pause + frame * 4);
  const segments = splitSpeechWithMeta(samples);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].audio.length, pause + frame * 2);
  checkCoverage(samples, segments);
});

test('overflow retries use exact audio positions even for nested off-center splits', () => {
  const start = 3 * rate;
  const samples = voice(start + 28 * rate + 37);
  const audio = samples.subarray(start);
  const pause = Math.floor(audio.length / 2) + 10 * frame;
  audio.fill(0, pause, pause + frame);
  const [first, second] = splitOverflowSegment({
    audio,
    startMs: start / 16,
    endMs: samples.length / 16,
    gapBeforeMs: 2500,
  });
  assert.equal(first.audio.length, pause + frame / 2);
  checkCoverage(samples, [first, second], start);
  const retries = [...splitOverflowSegment(first), ...splitOverflowSegment(second)];
  checkCoverage(samples, retries, start);
  assert.deepEqual(
    retries.map((s) => s.gapBeforeMs),
    [2500, 0, 0, 0],
  );
});

test('timed speech gating rejects clicks and invalid tails and honors quiet speech mode', () => {
  const audio = new Float32Array(30 * rate + 1);
  audio[500] = 0.8;
  assert.deepEqual(splitSpeechWithMeta(audio), []);
  audio[audio.length - 1] = NaN;
  assert.throws(() => splitSpeechWithMeta(audio), /Invalid audio/);
  const quiet = voice(rate, 0.001);
  assert.deepEqual(splitSpeechWithMeta(quiet), []);
  checkCoverage(quiet, splitSpeechWithMeta(quiet, true));
});
