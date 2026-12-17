// Run a local speech corpus without putting audio or transcriptions into logs.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createSpeech } from '../desktop/speech.cjs';
import { readWav, measure } from './benchmark.mjs';

export async function evaluate(clips, recognize, readSamples) {
  const totals = new Map();
  const rows = [];
  for (const [key, clip] of Object.entries(clips)) {
    if (
      !/^[a-zA-Z0-9_-]{1,90}$/.test(key) ||
      !/^(?:[a-z]{2,3}|auto)$/.test(clip?.language) ||
      typeof clip?.reference !== 'string'
    )
      throw new Error('Invalid clip metadata.');
    const { language, reference } = clip;
    const missed = measure(reference, '', language);
    const samples = await readSamples(key);
    const start = performance.now();
    let score,
      failed = false;
    try {
      score = measure(reference, await recognize(samples, language), language);
    } catch {
      // Keep an abstention in the denominator and surface the failure count.
      score = missed;
      failed = true;
    } finally {
      samples.fill(0);
    }
    const ms = Math.round(performance.now() - start);
    const total = totals.get(language) ?? {
      language,
      clips: 0,
      failed: 0,
      referenceWords: 0,
      errors: 0,
      ms: 0,
    };
    total.clips++;
    total.failed += Number(failed);
    total.referenceWords += score.referenceWords;
    total.errors += score.errors;
    total.ms += ms;
    totals.set(language, total);
    rows.push({ key, language, ...score, failed, ms });
  }
  if (!rows.length) throw new Error('No recordings in selected.json.');
  return {
    rows,
    totals: [...totals.values()].map((t) => ({ ...t, wordErrorRate: t.errors / t.referenceWords })),
  };
}

async function main() {
  const {
    positionals: [folder],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      cache: { type: 'string', default: '.cache/voxa' },
      model: { type: 'string', default: 'base' },
      download: { type: 'boolean' },
    },
  });
  if (!folder) throw new Error('Usage: node scripts/evaluate.mjs folder --model base [--download]');
  const clips = JSON.parse(await readFile(join(folder, 'selected.json'), 'utf8'));
  const speech = createSpeech(values.cache);
  try {
    await speech.load(values.model, values.download);
    const result = await evaluate(
      clips,
      (samples, language) => speech.transcribe(samples, { model: values.model, language }),
      async (key) => readWav(await readFile(join(folder, key + '.wav'))),
    );
    console.log(JSON.stringify({ model: values.model, ...result }, null, 2));
    if (result.rows.some((r) => r.failed)) process.exitCode = 1;
  } finally {
    speech.close();
  }
}
if (import.meta.main)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
