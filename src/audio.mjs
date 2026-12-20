// Audio never goes through a temporary file, server, or browser speech API.
const RATE = 16_000;
const MAX_SECONDS = 20 * 60;

export async function microphones() {
  const devices = (await globalThis.navigator?.mediaDevices?.enumerateDevices?.()) ?? [];
  return devices
    .filter((d) => d.kind === 'audioinput' && d.deviceId)
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
}

function microphoneError(error) {
  const message = {
    NotAllowedError: 'Allow microphone access in system settings, then try again.',
    NotFoundError: 'No microphone found. Connect a microphone and try again.',
    OverconstrainedError: 'Your selected microphone is unavailable. Choose another input.',
    NotReadableError: 'Could not open your microphone. Check whether another app is using it.',
  }[error.name];
  return message ? new Error(message, { cause: error }) : error;
}

function checkSamples(samples) {
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i])) throw new Error('The audio contains invalid samples.');
  }
  if (!samples.some((x) => Math.abs(x) > 0.00001)) {
    throw new Error('No sound detected. Check your input and try again.');
  }
  return samples;
}

/**
 * Request microphone access only when recording starts. stop() drains the
 * last partial worklet frame. On the time limit the input closes automatically
 * and the caller can still collect the buffered samples by calling stop().
 */
export async function record({
  deviceId,
  onLevel,
  onLimit,
  onError,
  maxSeconds = MAX_SECONDS,
  whisperMode = false,
  signal,
} = {}) {
  signal?.throwIfAborted();
  const media = globalThis.navigator?.mediaDevices;
  if (!media?.getUserMedia || !globalThis.AudioContext || !globalThis.AudioWorkletNode) {
    throw new Error('Microphone recording needs a secure window with Web Audio support.');
  }
  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0) throw new RangeError('Invalid recording limit.');
  const limit = Math.max(1, Math.floor(Math.min(MAX_SECONDS, maxSeconds) * RATE));
  const chunks = [];
  let count = 0;
  let stream, context, source, worklet, timer, drainTimer, failure;
  let state = 'starting';
  const drained = Promise.withResolvers();

  function stopTracks() {
    for (const track of stream?.getTracks() || []) {
      track.removeEventListener('ended', disconnected);
      track.stop();
    }
    stream = null;
  }

  function close() {
    state = 'closed';
    clearTimeout(timer);
    clearTimeout(drainTimer);
    signal?.removeEventListener('abort', cancel);
    stopTracks();
    source?.disconnect();
    worklet?.disconnect();
    worklet?.port.close();
    if (context && context.state !== 'closed') context.close().catch(() => {});
    drained.resolve();
  }

  function cancel() {
    if (state === 'closed') return;
    failure = new DOMException('Recording cancelled.', 'AbortError');
    chunks.length = 0;
    close();
  }

  function fail(error) {
    if (state === 'closed') return;
    const notify = state === 'recording';
    failure = error;
    chunks.length = 0;
    close();
    if (notify) onError?.(error);
  }

  function disconnected() {
    fail(new Error('Microphone disconnected. Choose a working input and try again.'));
  }

  function end(limited = false) {
    if (state !== 'recording') return;
    state = 'draining';
    clearTimeout(timer);
    stopTracks();
    drainTimer = setTimeout(() => fail(new Error('Audio processing stopped unexpectedly.')), 2000);
    worklet.port.postMessage('finish');
    if (limited) onLimit?.();
  }

  let result;
  async function collect() {
    end();
    await drained.promise;
    if (failure) throw failure;
    const output = new Float32Array(count);
    let pos = 0;
    for (const chunk of chunks) {
      output.set(chunk, pos);
      pos += chunk.length;
    }
    chunks.length = 0;
    return checkSamples(output);
  }

  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const request = media
      .getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          channelCount: { ideal: 1 },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })
      .then((input) => {
        // A cancelled permission prompt may resolve much later.
        stream = input;
        if (failure) stopTracks();
      });
    await Promise.race([request, drained.promise]);
    if (failure) throw failure;
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') throw new Error('No active microphone found.');
    track.addEventListener('ended', disconnected);
    context = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
    if (context.sampleRate !== RATE) throw new Error('16 kHz recording is unavailable on this device.');
    const ready = Promise.all([
      context.resume(),
      context.audioWorklet.addModule(new URL('./processor.js', import.meta.url)),
    ]);
    await Promise.race([ready, drained.promise]);
    if (failure) throw failure;
    source = context.createMediaStreamSource(stream);
    worklet = new AudioWorkletNode(context, 'voxa-capture', {
      channelCount: 1,
      channelCountMode: 'explicit',
      outputChannelCount: [1],
    });
    worklet.onprocessorerror = () => fail(new Error('The audio processor stopped. Please try again.'));
    worklet.port.onmessage = ({ data }) => {
      if (state === 'closed') return;
      if (data === null) return close();
      if (count === limit) return;
      const samples = data.subarray(0, limit - count);
      if (whisperMode) {
        // Gentle boost for quiet close-mic speech with safe clamping.
        for (let i = 0; i < samples.length; i++) {
          samples[i] = Math.max(-1, Math.min(1, samples[i] * 1.8));
        }
      }
      chunks.push(samples);
      count += samples.length;
      if (state !== 'recording') return;
      let power = 0;
      for (const x of samples) power += x * x;
      onLevel?.(Math.min(1, Math.sqrt(power / samples.length) * 5));
      if (count >= limit) end(true);
    };
    source.connect(worklet);
    worklet.connect(context.destination);
    state = 'recording';
    // Wall-clock fallback also stops a stalled or muted device.
    timer = setTimeout(() => end(true), (limit * 1000) / RATE);
    return { stop: () => (result ??= collect()), cancel };
  } catch (error) {
    if (state !== 'closed') close();
    throw microphoneError(error);
  }
}

/** Import user-selected recordings without opening a microphone or speaker. */
export async function decodeFile(file) {
  if (!globalThis.OfflineAudioContext) throw new Error('File decoding needs Web Audio support.');
  if (!file?.size) throw new Error('Choose a non-empty audio file.');
  if (file.size > 256 * 1024 * 1024) throw new Error('Choose an audio file smaller than 256 MB.');
  const decoder = new OfflineAudioContext(1, 1, RATE);
  let audio;
  try {
    audio = await decoder.decodeAudioData(await file.arrayBuffer());
  } catch (cause) {
    throw new Error('Cannot decode this audio file. Try a WAV, MP3 or WebM recording.', { cause });
  }
  if (audio.length > RATE * MAX_SECONDS) throw new Error('Choose a recording of 20 minutes or less.');
  const mono = new Float32Array(audio.length);
  for (let i = 0; i < audio.numberOfChannels; i++) {
    const channel = audio.getChannelData(i);
    for (let j = 0; j < mono.length; j++) mono[j] += channel[j] / audio.numberOfChannels;
  }
  return checkSamples(mono);
}
