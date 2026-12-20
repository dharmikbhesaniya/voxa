'use strict';
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const models = ['tiny', 'base', 'small', 'turbo'];
const maxSamples = 16_000 * 3600;

function validateModel(id) {
  if (!models.includes(id)) throw new Error('Choose a supported Whisper model.');
}

function createSpeech(cacheDir, onProgress = () => {}) {
  const directory = path.resolve(cacheDir);
  let worker,
    pending,
    closed = false,
    sequence = 0;

  function settle(error, text) {
    const job = pending;
    pending = null;
    if (error) job?.reject(error);
    else job?.resolve(text);
  }

  function spawn() {
    // Native ONNX Runtime reads the actual process environment during startup.
    // A JS worker's private copy of process.env cannot disable its POSIX uploader.
    // Windows ETW diagnostics are separately controlled by the operating system.
    process.env.ORT_DISABLE_TELEMETRY = '1';
    const child = new Worker(path.join(__dirname, 'inference.cjs'), { workerData: directory });
    child.on('message', ({ id, progress, error, text }) => {
      // Ignore all stale progress and results after cancellation, even if the
      // worker was finishing a native operation when cancel() arrived.
      if (id !== pending?.id || child !== worker) return;
      if (progress) onProgress(progress);
      else settle(error ? new Error(error) : null, text);
    });
    function stopped() {
      if (child !== worker) return;
      worker = null;
      settle(new Error('The speech worker stopped. Retry or choose a smaller model.'));
    }
    child.on('error', stopped);
    child.on('exit', stopped);
    return child;
  }

  function request(payload) {
    if (closed) throw new Error('Speech engine closed.');
    if (pending) throw new Error('Please finish the current speech operation first.');
    worker ??= spawn();
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending = { id, resolve, reject };
      try {
        // Copy to the worker. The caller can still clear or retry its recording.
        worker.postMessage({ id, ...payload });
      } catch (error) {
        settle(error);
      }
    });
  }

  function cancel() {
    if (!pending) return;
    worker.postMessage({ cancel: pending.id });
    settle(new DOMException('Speech operation cancelled.', 'AbortError'));
  }

  return {
    async load(model, allowDownload = false) {
      validateModel(model);
      return request({ model, allowDownload: allowDownload === true });
    },
    async transcribe(
      samples,
      {
        model = 'base',
        language = 'auto',
        translate = false,
        prompt = '',
        whisperMode = false,
        includeSegments = false,
      } = {},
    ) {
      validateModel(model);
      if (!(samples instanceof Float32Array) || samples.length > maxSamples) {
        throw new Error('Expected up to one hour of mono 16 kHz float audio.');
      }
      if (typeof language !== 'string' || !/^[a-z]{2,3}$|^auto$/.test(language)) {
        throw new Error('Use a Whisper language code or auto.');
      }
      if (translate && model === 'turbo')
        throw new Error('Choose Tiny, Base or Small for English translation.');
      if (typeof prompt !== 'string') throw new Error('Expected text for spelling hints.');
      return request({
        model,
        samples,
        language,
        translate: translate === true,
        whisperMode: whisperMode === true,
        includeSegments: includeSegments === true,
        prompt: prompt.slice(0, 1024),
      });
    },
    cancel,
    close() {
      cancel();
      closed = true;
      // Give ONNX Runtime a chance to release native state between calls.
      worker?.postMessage({ close: true });
      worker = null;
    },
  };
}

module.exports = { createSpeech };
