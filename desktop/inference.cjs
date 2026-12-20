'use strict';
const { createHash, randomUUID } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, rename, rm } = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const { parentPort, workerData: cache } = require('node:worker_threads');
const { availableParallelism } = require('node:os');
const path = require('node:path');

// Immutable onnx-community/whisper-* snapshots. Each [byte count, SHA-256]
// matches the file at the same position in filenames. No remote code is loaded.
const filenames = [
  'config.json',
  'generation_config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'preprocessor_config.json',
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx',
];
const models = {
  tiny: {
    repo: 'onnx-community/whisper-tiny',
    revision: 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7',
    files: [
      [2243, '46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d'],
      [3772, 'f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1'],
      [2480466, '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'],
      [282683, '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce'],
      [339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
      [10124990, '2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19'],
      [30719241, '25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3'],
    ],
  },
  base: {
    repo: 'onnx-community/whisper-base',
    revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    files: [
      [2243, 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b'],
      [3832, '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0'],
      [2480466, '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'],
      [282682, '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573'],
      [339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
      [23201314, '5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46'],
      [53693315, 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b'],
    ],
  },
  small: {
    repo: 'onnx-community/whisper-small',
    revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732',
    files: [
      [2227, '457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18'],
      [3893, 'f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0'],
      [2480466, '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'],
      [282683, '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce'],
      [339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
      [92326160, 'a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92'],
      [156750845, 'ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9'],
    ],
  },
  turbo: {
    repo: 'onnx-community/whisper-large-v3-turbo',
    revision: '360ebcde2559d60bb474678be3c1de9ef347d01a',
    files: [
      [1332, '35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1'],
      [3897, '16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f'],
      [2480617, '6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca'],
      [282843, '844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389'],
      [340, '7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711'],
      [644822195, 'd2f853dc3254fdc0079f55dd4433ea716ac98ec5574d3b475f288f2a77cebba9'],
      [439936716, '61481bd3be3a445d5a4b9070e8f8b2c6cc4fbbbbdc9f0e7ed048a132b8b84e0d'],
    ],
  },
};

async function validFile(file, size, digest, signal) {
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    for await (const chunk of createReadStream(file, { signal })) {
      bytes += chunk.length;
      if (bytes > size) return false;
      hash.update(chunk);
    }
    return bytes === size && hash.digest('hex') === digest;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function download(file, url, size, digest, signal, onBytes) {
  const partial = file + '.' + randomUUID() + '.part';
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60 * 1000)]),
      credentials: 'omit',
    });
    if (!response.ok) throw new Error('Model download failed (HTTP ' + response.status + ').');
    const hash = createHash('sha256');
    let bytes = 0;
    await pipeline(
      response.body,
      async function* (source) {
        for await (const chunk of source) {
          bytes += chunk.length;
          if (bytes > size) throw new Error('Model file exceeds expected size.');
          onBytes(bytes);
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(partial, { flags: 'wx', mode: 0o600 }),
      { signal },
    );
    if (bytes !== size || hash.digest('hex') !== digest) {
      throw new Error('Download integrity check failed. Please retry.');
    }
    await rename(partial, file);
  } finally {
    await rm(partial, { force: true });
  }
}

let recognizer, loaded;
async function prepare(model, allowDownload, signal, progress) {
  if (loaded === model) return;
  const { repo, revision, files } = models[model];
  const folder = path.join(cache, model, revision);
  const total = files.reduce((sum, [bytes]) => sum + bytes, 0);
  let done = 0;
  progress('Checking local model', 0);
  for (const [i, name] of filenames.entries()) {
    const file = path.join(folder, name);
    const [size, digest] = files[i];
    signal.throwIfAborted();
    if (!(await validFile(file, size, digest, signal))) {
      if (!allowDownload)
        throw new Error('Model missing or incomplete. Download the selected model first.');
      const url = 'https://huggingface.co/' + repo + '/resolve/' + revision + '/' + name;
      await download(file, url, size, digest, signal, (bytes) =>
        progress('Downloading Whisper ' + model, Math.floor((95 * (done + bytes)) / total)),
      );
    }
    done += size;
  }

  signal.throwIfAborted();
  progress('Loading local model', 96);
  loaded = undefined;
  await recognizer?.dispose();
  recognizer = undefined;
  const hf = require('@huggingface/transformers');
  hf.env.allowRemoteModels = false;
  hf.env.useFSCache = false;
  hf.env.useBrowserCache = false;
  hf.env.allowLocalModels = true;
  recognizer = await hf.pipeline('automatic-speech-recognition', folder, {
    // These quantized models are self-contained. Only use the checked files.
    device: 'cpu',
    dtype: 'q8',
    local_files_only: true,
    use_external_data_format: false,
    session_options: { intraOpNumThreads: Math.min(4, availableParallelism()), interOpNumThreads: 1 },
  });
  loaded = model;
  progress('Model ready', 100);
}

// Serialise the native sessions, including the gap between cancellation and
// actual interruption of an ONNX call. No audio or context is written to disk.
let tail = Promise.resolve();
const jobs = new Map();
if (parentPort)
  parentPort.on('message', (job) => {
    if (job.cancel) return jobs.get(job.cancel)?.abort();
    if (job.close) {
      tail.finally(async () => {
        await recognizer?.dispose();
        parentPort.close();
      });
      return;
    }
    const { id, samples, model, allowDownload, whisperMode } = job;
    const controller = new AbortController();
    jobs.set(id, controller);
    const { signal } = controller;
    let lastPercent, lastMessage;
    function progress(message, percent) {
      if (message === lastMessage && percent === lastPercent) return;
      lastMessage = message;
      lastPercent = percent;
      parentPort.postMessage({ id, progress: { message, percent } });
    }
    tail = tail.then(async () => {
      try {
        signal.throwIfAborted();
        const rawChunks = samples ? splitSpeech(samples, whisperMode === true) : [];
        const metaChunks =
          samples && job.includeSegments ? splitSpeechWithMeta(samples, whisperMode === true) : null;
        if (!samples || rawChunks.length) await prepare(model, allowDownload, signal, progress);
        const text = samples
          ? await decode(metaChunks || rawChunks, job, signal, progress)
          : undefined;
        parentPort.postMessage({ id, text });
      } catch (error) {
        const message =
          error.message === 'fetch failed'
            ? 'Could not download the model. Check your internet connection and retry.'
            : error.message;
        parentPort.postMessage({ id, error: message });
      } finally {
        samples?.fill(0);
        jobs.delete(id);
      }
    });
  });

function splitSpeechWithMeta(samples, whisperMode = false) {
  const frame = 320; // 20 ms
  const threshold = whisperMode ? 0.0007 ** 2 : 0.002 ** 2;
  const levels = [];
  for (let i = 0; i < samples.length; i += frame) {
    let total = 0,
      power = 0;
    const length = Math.min(frame, samples.length - i);
    for (let j = i; j < i + length; j++) {
      const value = samples[j];
      if (!Number.isFinite(value) || Math.abs(value) > 1.01) throw new Error('Invalid audio samples.');
      total += value;
      power += value * value;
    }
    levels.push(Math.max(0, power / length - (total / length) ** 2));
  }

  // Split on silences >= 1.8 s (90 frames) or near 22-28 s to keep Whisper bounded
  // and preserve real inter-paragraph pauses as gapBeforeMs.
  const runs = [];
  let inRun = false;
  let runStart = 0;
  let runEnd = 0;
  let runActive = 0;
  let silence = 0;
  for (let i = 0; i < levels.length; i++) {
    const voiced = levels[i] >= threshold;
    if (voiced) {
      if (!inRun) {
        inRun = true;
        runStart = i;
        runActive = 0;
      }
      runEnd = i;
      runActive++;
      silence = 0;
    } else if (inRun) {
      silence++;
      if (silence >= 90) {
        if (runActive >= 4) runs.push([runStart, runEnd + 1]);
        inRun = false;
        silence = 0;
      }
    }
  }
  if (inRun && runActive >= 4) runs.push([runStart, runEnd + 1]);

  const segments = [];
  let prevEndFrame = null;
  for (const [rs, re] of runs) {
    let cur = rs;
    while (cur < re) {
      let end = re;
      if (end - cur > 1500) {
        let best = Infinity;
        end = cur + 1400;
        for (let i = end; i >= cur + 1100; i--) {
          const energy = levels[i - 2] + levels[i - 1] + levels[i] + levels[i + 1];
          if (energy < best) {
            best = energy;
            end = i;
          }
        }
      }
      const sFrame = Math.max(0, cur - 12);
      const eFrame = Math.min(levels.length, end + 13);
      const gapBeforeMs = prevEndFrame === null ? 0 : Math.max(0, (cur - prevEndFrame) * 20);
      segments.push({
        audio: samples.subarray(sFrame * frame, eFrame * frame),
        startMs: sFrame * 20,
        endMs: eFrame * 20,
        gapBeforeMs,
      });
      prevEndFrame = end;
      cur = end;
    }
  }
  return segments;
}

// A light energy gate for 16 kHz mono PCM. Measure variation, so DC offset or
// a single click cannot turn an empty recording into a fabricated transcript.
// Bound memory by slicing near a quiet spot before Whisper's 30-second limit.
function splitSpeech(samples, whisperMode = false) {
  const frame = 320; // 20 ms
  const levels = [];
  for (let i = 0; i < samples.length; i += frame) {
    let total = 0,
      power = 0;
    const length = Math.min(frame, samples.length - i);
    for (let j = i; j < i + length; j++) {
      const value = samples[j];
      if (!Number.isFinite(value) || Math.abs(value) > 1.01) throw new Error('Invalid audio samples.');
      total += value;
      power += value * value;
    }
    levels.push(Math.max(0, power / length - (total / length) ** 2));
  }

  const segments = [];
  for (let start = 0; start < levels.length;) {
    let end = levels.length;
    if (end - start > 1500) {
      let best = Infinity;
      end = start + 1400;
      for (let i = end; i >= start + 1100; i--) {
        const energy = levels[i - 2] + levels[i - 1] + levels[i] + levels[i + 1];
        if (energy < best) {
          best = energy;
          end = i;
        }
      }
    }
    const threshold = whisperMode ? 0.0007 ** 2 : 0.002 ** 2;
    let first,
      last,
      active = 0;
    for (let i = start; i < end; i++) {
      if (levels[i] < threshold) continue;
      first ??= i;
      last = i;
      active++;
    }
    if (active >= 4) {
      segments.push(
        samples.subarray(Math.max(start, first - 12) * frame, Math.min(end, last + 13) * frame),
      );
    }
    start = end;
  }
  return segments;
}

// Transformers.js 4.3 defaults to English when language is absent. Probe
// Whisper's first-token logits, restricted to its supported language tokens.
async function detectLanguage(features, config) {
  const { Tensor } = require('@huggingface/transformers');
  const { logits } = await recognizer.model({
    input_features: features,
    decoder_input_ids: new Tensor('int64', [BigInt(config.decoder_start_token_id)], [1, 1]),
  });
  const scores = logits.data;
  return Object.values(config.lang_to_id).reduce((a, b) => (scores[a] > scores[b] ? a : b));
}

// A decoder can get stuck emitting a short phrase or a number until the
// token budget is exhausted. Do not count prompt tokens or normal stutters.
function repeatingTail(ids, skip = 0) {
  for (let period = 1; period <= 16; period++) {
    const length = Math.max(24, 5 * period);
    if (ids.length - skip < length) break;
    let i = ids.length - 1;
    const first = ids.length - length + period;
    while (i >= first && ids[i] === ids[i - period]) i--;
    if (i < first) return true;
  }
  return false;
}

// Whisper tokens can represent only part of a Unicode character. On a full
// decoder window, retry smaller audio spans, cutting near a pause. A minimum
// length bounds retries even if the model never emits its end token.
function splitOverflow(chunk) {
  if (chunk.length < 8 * 16000)
    throw new Error('Incomplete transcript. Try a clearer recording or a different language or model.');
  let cut = Math.floor(chunk.length / 2);
  let minimum = Infinity;
  const start = cut - 16000;
  for (let left = start; left < start + 32000; left += 320) {
    let power = 0;
    for (let i = left; i < left + 320; i++) power += chunk[i] * chunk[i];
    if (power < minimum) {
      minimum = power;
      cut = left + 160;
    }
  }
  return [chunk.subarray(0, cut), chunk.subarray(cut)];
}

async function decode(chunks, { language, prompt, translate, includeSegments }, signal, progress) {
  if (!chunks.length) return includeSegments ? { text: '', segments: [] } : '';
  const { tokenizer, processor, model } = recognizer;
  const config = model.generation_config;
  let languageId = config.lang_to_id['<|' + language + '|>'];
  if (language !== 'auto' && !languageId) throw new Error('Unsupported Whisper language.');
  const context = tokenizer
    .encode(' ' + prompt.trim(), { add_special_tokens: false })
    .filter((id) => id < config.eos_token_id)
    .slice(0, 64);
  const prefix = prompt.trim() && context.length ? [config.prev_sot_token_id, ...context] : [];
  const result = [];
  const segResults = [];
  for (let i = 0; i < chunks.length; i++) {
    const entry = chunks[i];
    const chunk = entry instanceof Float32Array ? entry : entry.audio;
    signal.throwIfAborted();
    progress('Transcribing locally', Math.floor((i * 100) / chunks.length));
    const { input_features } = await processor(chunk);
    languageId ??= await detectLanguage(input_features, config);
    signal.throwIfAborted();
    const decoder = [
      ...prefix,
      config.decoder_start_token_id,
      languageId,
      config.task_to_id[translate ? 'translate' : 'transcribe'],
      config.no_timestamps_token_id,
    ];
    // Constrain repeated sequences only when the first pass has looped.
    // Applying this to every utterance would corrupt ordinary repeated speech.
    let tokens;
    for (const retry of [false, true]) {
      let loop = false;
      const ids = await model.generate({
        inputs: input_features,
        decoder_input_ids: decoder,
        // A per-second estimate clips several Indic scripts. Let the actual
        // token budget, including any supplied prompt, bound the generation.
        max_new_tokens: config.max_length - decoder.length,
        ...(retry ? { no_repeat_ngram_size: 6 } : {}),
        // Transformers.js 4.3.2's Whisper wrapper drops stopping_criteria.
        // End this single-item batch through the forwarded logits processor.
        logits_processor: [
          ([row], scores) => {
            loop = repeatingTail(row, decoder.length);
            if (signal.aborted || loop) {
              scores.data.fill(-Infinity);
              scores.data[config.eos_token_id] = 0;
            }
            return scores;
          },
        ],
      });
      signal.throwIfAborted();
      if (!loop) {
        // Exclude all supplied context rather than echoing spelling hints.
        tokens = ids[0].tolist().slice(decoder.length);
        // A retry that hits the length limit may still be generating garbage.
        if (retry && Number(tokens.at(-1)) !== config.eos_token_id) tokens = undefined;
        break;
      }
    }
    if (!tokens) throw new Error('Repetitive speech result. Try a larger model or a shorter recording.');
    if (Number(tokens.at(-1)) !== config.eos_token_id) {
      const parts = splitOverflow(chunk).map((audio, idx) =>
        entry instanceof Float32Array
          ? audio
          : {
              audio,
              startMs: idx === 0 ? entry.startMs : entry.startMs + Math.round((entry.endMs - entry.startMs) / 2),
              endMs: idx === 0 ? entry.startMs + Math.round((entry.endMs - entry.startMs) / 2) : entry.endMs,
              gapBeforeMs: idx === 0 ? entry.gapBeforeMs : 0,
            },
      );
      chunks.splice(i, 1, ...parts);
      i--;
      continue;
    }
    const text = tokenizer.decode(tokens, { skip_special_tokens: true }).trim();
    if (text.includes('\uFFFD'))
      throw new Error(
        'The model returned an incomplete character. Try a different model or a shorter recording.',
      );
    if (text) {
      result.push(text);
      if (includeSegments) {
        segResults.push({
          text,
          startMs: entry instanceof Float32Array ? 0 : entry.startMs,
          endMs: entry instanceof Float32Array ? 0 : entry.endMs,
          gapBeforeMs: entry instanceof Float32Array ? 0 : entry.gapBeforeMs,
        });
      }
    }
  }
  progress('Transcribed locally', 100);
  const joined = result.join(' ');
  return includeSegments ? { text: joined, segments: segResults } : joined;
}

// Worker internals for deterministic cache/integrity and segmentation tests.
module.exports = { splitSpeech, validFile, download, repeatingTail, splitOverflow };
