import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../scripts/evaluate.mjs';

test('corpus results use weighted WER, count missed clips, and keep text out of reports', async () => {
  const clips = {
    a: { reference: 'private', language: 'en' },
    b: { reference: 'one two three', language: 'en' },
    c: { reference: 'bonjour', language: 'fr' },
  };
  const audio = [];
  const report = await evaluate(
    clips,
    async (samples, lang) => {
      if (lang === 'fr') return 'bonjour';
      if (samples[0] === 2) throw new Error('recording rejected');
      return 'private';
    },
    async () => {
      const samples = Float32Array.of(audio.length + 1);
      audio.push(samples);
      return samples;
    },
  );
  assert.equal(report.totals[0].wordErrorRate, 0.75);
  assert.equal(report.totals[0].failed, 1);
  assert.equal(report.totals[1].wordErrorRate, 0);
  assert.ok(audio.every((a) => a[0] === 0));
  assert.doesNotMatch(JSON.stringify(report), /private|bonjour/);
});

test('a corpus key cannot escape its input folder', async () => {
  let read = false;
  await assert.rejects(
    evaluate({ '../private': { language: 'en', reference: 'one' } }, null, () => {
      read = true;
    }),
    /metadata/,
  );
  assert.equal(read, false);
  await assert.rejects(evaluate({}, null, null), /No recordings/);
});
