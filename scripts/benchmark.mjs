import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createSpeech } from '../desktop/speech.cjs';

// Usage: npm run bench -- clip.wav "reference words" --model tiny --download
// Use --reference file.txt to avoid putting private text in shell history.
export function readWav(wav) {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Expected a RIFF WAV file.');
  }
  let validFormat = false;
  for (let i = 12; i + 8 <= wav.length;) {
    const tag = wav.toString('ascii', i, i + 4);
    const size = wav.readUInt32LE(i + 4);
    i += 8;
    if (i + size > wav.length) throw new Error('Truncated WAV chunk.');
    if (tag === 'fmt ' && size >= 16) {
      validFormat =
        wav.readUInt16LE(i) === 1 &&
        wav.readUInt16LE(i + 2) === 1 &&
        wav.readUInt32LE(i + 4) === 16000 &&
        wav.readUInt16LE(i + 14) === 16;
    }
    if (tag === 'data') {
      if (!validFormat || !size || size % 2) throw new Error('Use nonempty 16 kHz mono 16-bit PCM WAV.');
      const samples = new Float32Array(size / 2);
      for (let j = 0; j < samples.length; j++) samples[j] = wav.readInt16LE(i + 2 * j) / 32768;
      return samples;
    }
    i += size + (size % 2);
  }
  throw new Error('Missing WAV data.');
}

// Edit distance in O(hypothesis length) memory. Use Unicode word boundaries,
// retain combining marks and ignore case, whitespace and punctuation.
export function measure(reference, hypothesis, language = 'auto') {
  const segmenter = new Intl.Segmenter(language === 'auto' ? 'und' : language, { granularity: 'word' });
  const words = (text) =>
    [...segmenter.segment(text.normalize('NFKC').toLowerCase().replace(/['’]/gu, ''))]
      .filter((word) => word.isWordLike)
      .map((word) => word.segment);
  const expected = words(reference);
  const actual = words(hypothesis);
  if (!expected.length) throw new Error('Reference must contain words.');
  const row = Array.from({ length: actual.length + 1 }, (_, i) => i);
  for (const word of expected) {
    let prev = row[0]++;
    for (let j = 1; j <= actual.length; j++) {
      const diagonal = prev;
      prev = row[j];
      row[j] = Math.min(row[j - 1] + 1, row[j] + 1, diagonal + Number(word !== actual[j - 1]));
    }
  }
  const errors = row.at(-1);
  return { referenceWords: expected.length, errors, wordErrorRate: errors / expected.length };
}

async function run() {
  const {
    positionals: [file, reference],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      model: { type: 'string', default: 'base' },
      language: { type: 'string', default: 'auto' },
      cache: { type: 'string', default: '.cache/voxa' },
      download: { type: 'boolean' },
      reference: { type: 'string' },
      show: { type: 'boolean' },
    },
  });
  const expected = values.reference ? await readFile(values.reference, 'utf8') : reference;
  if (!file || !expected) {
    throw new Error(
      'npm run bench -- audio.wav --reference expected.txt [--model tiny --language en --download --show]',
    );
  }
  const samples = readWav(await readFile(file));
  const engine = createSpeech(values.cache);
  try {
    const { model, language } = values;
    const start = performance.now();
    await engine.load(model, values.download);
    const ready = performance.now();
    const transcript = await engine.transcribe(samples, { model, language });
    const elapsed = performance.now() - ready;
    const stats = measure(expected, transcript, language);
    console.log(
      JSON.stringify(
        {
          model,
          language,
          ...stats,
          audioSeconds: samples.length / 16000,
          setupMs: Math.round(ready - start),
          inferenceMs: Math.round(elapsed),
          realTimeFactor: elapsed / (samples.length / 16),
          ...(values.show ? { transcript } : {}),
        },
        null,
        2,
      ),
    );
  } finally {
    engine.close();
  }
}

if (import.meta.main)
  run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
