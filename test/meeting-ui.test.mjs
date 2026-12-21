import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { mergeSegments, summarizeMeeting } from '../desktop/meeting.cjs';
import { renderMeetings } from '../src/meetings.mjs';
import { initialData } from '../src/session.mjs';

const settle = () => new Promise((resolve) => setImmediate(resolve));

// Use the real recorder and renderer with simulated audio hardware, IPC and a
// minimal DOM. No microphone, speaker, models or file persistence are involved.
async function mount(t, { data = initialData(), save = async () => true, secure = true } = {}) {
  const nodes = [],
    events = [],
    states = [],
    starts = [],
    stops = [],
    speech = [];
  const listeners = new Set();
  class Element {
    constructor() {
      nodes.push(this);
      this.children = [];
      this.style = {};
      this.isConnected = true;
    }
    append(...items) {
      this.children.push(...items);
    }
    add(item) {
      this.append(item);
    }
    get lastChild() {
      return this.children.at(-1);
    }
    replaceChildren(...items) {
      this.children = items;
    }
    setAttribute() {}
  }

  let processor;
  const globals = ['Option', 'document', 'AudioContext', 'AudioWorkletNode', 'navigator'];
  const prior = globals.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() =>
    globals.forEach((name, i) => {
      if (prior[i]) Object.defineProperty(globalThis, name, prior[i]);
      else delete globalThis[name];
    }),
  );
  globalThis.Option = Element;
  globalThis.document = { createElement: () => new Element(), createTextNode: (text) => text };
  const track = {
    readyState: 'live',
    addEventListener() {},
    removeEventListener() {},
    stop() {
      events.push('mic.stop');
    },
  };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const media = {
    async getUserMedia() {
      events.push('mic.start');
      return stream;
    },
  };
  Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: media }, configurable: true });
  globalThis.AudioContext = class {
    sampleRate = 16000;
    audioWorklet = { async addModule() {} };
    async resume() {}
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
    async close() {}
  };
  globalThis.AudioWorkletNode = class {
    constructor() {
      processor = this;
    }
    port = {
      postMessage: (value) => {
        assert.equal(value, 'finish');
        queueMicrotask(() => this.port.onmessage({ data: null }));
      },
      close() {},
    };
    connect() {}
    disconnect() {}
  };

  const bridge = {
    async detectMeeting() {
      return { loopbackAvailable: true };
    },
    async mic() {
      return true;
    },
    async abort() {
      events.push('speech.abort');
    },
    onMeetingLevel(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async startMeetingLoopback(id) {
      starts.push(id);
      events.push('system.start');
      return { started: true };
    },
    async stopMeetingLoopback(id) {
      stops.push(id);
      events.push('system.stop');
      return { samples: Float32Array.of(0.4), stopped: true };
    },
    async transcribe(samples) {
      speech.push(samples);
      const text = samples[0] < 0.35 ? 'I am speaking.' : 'The remote participant speaks.';
      return { segments: [{ startMs: 0, endMs: 600, text }] };
    },
    async mergeMeetingSegments(...args) {
      return mergeSegments(...args);
    },
    summarizeMeeting,
  };
  const container = new Element();
  const cleanup = renderMeetings(container, {
    bridge,
    data,
    save,
    system: { secure },
    ready: () => true,
    icon: () => '',
    toast: (msg) => events.push(msg),
    onMeetingState: (phase, cancel, id) => states.push({ phase, cancel, id }),
  });
  t.after(cleanup);
  await settle();
  const button = nodes.find((node) => node.textContent === 'Start meeting notes');
  const note = nodes.find((node) => node.className === 'meet-note');
  const emit = (event) => listeners.forEach((fn) => fn(event));
  return {
    data,
    bridge,
    media,
    stream,
    events,
    states,
    starts,
    stops,
    listeners,
    nodes,
    button,
    note,
    speech,
    emit,
    cleanup,
    click: () => button.onclick(),
    cancel: () => states.at(-1).cancel(),
    buffer: (value = 0.3) => processor.port.onmessage({ data: Float32Array.of(value) }),
    failDrain: () => {
      processor.port.postMessage = () => processor.onprocessorerror();
    },
  };
}

test('a silent mic still stops system capture and preserves the remote transcript', async (t) => {
  const ui = await mount(t);
  await ui.click();
  ui.buffer(0);
  await ui.click();
  assert.deepEqual(ui.events, ['mic.start', 'system.start', 'mic.stop', 'system.stop']);
  assert.equal(ui.starts.length, 1);
  assert.ok(ui.starts[0]);
  assert.ok(ui.states.every((state) => state.id === ui.starts[0]));
  assert.deepEqual(ui.stops, ui.starts);
  assert.equal(ui.data.meetings[0].segments[0].speaker, 'Others');
  assert.match(ui.note.textContent, /microphone/i);
  assert.deepEqual(
    ui.states.map((state) => state.phase),
    ['starting', 'recording', 'processing', 'idle'],
  );
  assert.equal(ui.speech[0][0], 0);
});

test('a failed mic drain does not strand the system helper', async (t) => {
  const ui = await mount(t);
  await ui.click();
  ui.failDrain();
  await ui.click();
  assert.deepEqual(ui.stops, ui.starts);
  assert.equal(ui.data.meetings[0].segments[0].speaker, 'Others');
  assert.match(ui.data.meetings[0].warning, /audio processor/i);
});

test('leaving while permission is pending prevents late recordings and removes the meter listener', async (t) => {
  const ui = await mount(t);
  const grant = Promise.withResolvers();
  ui.bridge.mic = () => grant.promise;
  const start = ui.click();
  await ui.click();
  assert.equal(ui.states.length, 1);
  assert.equal(ui.listeners.size, 1);
  ui.cleanup();
  grant.resolve(true);
  await start;
  assert.equal(ui.listeners.size, 0);
  assert.deepEqual(ui.events, []);
  assert.equal(ui.states.at(-1).phase, 'idle');
});

test('a microphone stream arriving after cancel is closed without starting system capture', async (t) => {
  const ui = await mount(t);
  const opened = Promise.withResolvers();
  ui.media.getUserMedia = () => opened.promise;
  const start = ui.click();
  await settle();
  ui.cancel();
  opened.resolve(ui.stream);
  await start;
  assert.deepEqual(ui.events, ['mic.stop']);
  assert.equal(ui.button.disabled, false);
});

test('a late startup and late notifications cannot interrupt a new session', async (t) => {
  const ui = await mount(t);
  const pending = Promise.withResolvers();
  const begin = ui.bridge.startMeetingLoopback;
  ui.bridge.startMeetingLoopback = (id) => {
    ui.starts.push(id);
    return pending.promise;
  };
  const starting = ui.click();
  await settle();
  const oldCancel = ui.states.at(-1).cancel;
  ui.cancel();
  assert.deepEqual(ui.stops, [ui.starts[0]]);
  ui.bridge.startMeetingLoopback = begin;
  await ui.click();
  pending.resolve({ started: true });
  await starting;
  ui.emit({ id: ui.starts[0], error: 'late' });
  assert.doesNotMatch(ui.note.textContent, /interrupted/i);
  assert.ok(ui.stops.every((id) => id === ui.starts[0]));
  assert.notEqual(ui.starts[0], ui.starts[1]);
  assert.equal(ui.states.at(-1).phase, 'recording');
  ui.emit({ id: ui.starts[1], error: 'helper stopped' });
  assert.match(ui.note.textContent, /interrupted/i);
  oldCancel();
  assert.equal(ui.states.at(-1).phase, 'recording');
});

test('two failed decodes are not saved as a silent meeting', async (t) => {
  const ui = await mount(t);
  ui.bridge.transcribe = async () => {
    throw Error('Speech worker unavailable');
  };
  await ui.click();
  ui.buffer();
  await ui.click();
  assert.equal(ui.data.meetings.length, 0);
  assert.match(ui.note.textContent, /could not transcribe microphone/i);
  assert.match(ui.note.textContent, /could not transcribe system/i);
  assert.doesNotMatch(ui.note.textContent, /saved|no speech/i);
});

test('a failed channel leaves usable notes with a warning and no false persistence claim', async (t) => {
  const ui = await mount(t, { secure: false });
  const decode = ui.bridge.transcribe;
  ui.bridge.transcribe = async (samples) => {
    if (samples[0] > 0.35) throw Error('System ASR failed');
    return decode(samples);
  };
  await ui.click();
  ui.buffer();
  await ui.click();
  const meeting = ui.data.meetings[0];
  assert.deepEqual(
    meeting.segments.map((s) => s.speaker),
    ['You'],
  );
  assert.match(meeting.warning, /transcribe system/i);
  assert.match(ui.note.textContent, /until you quit/i);
  assert.doesNotMatch(ui.note.textContent, /saved locally/i);
});

test('storage failure keeps an exportable draft across remount and lets the user retry', async (t) => {
  const ui = await mount(t, { save: async () => false });
  await ui.click();
  ui.buffer();
  await ui.click();
  assert.match(ui.note.textContent, /not saved/i);
  assert.doesNotMatch(ui.note.textContent, /saved locally/i);
  assert.equal(ui.data.meetings.length, 0);
  assert.ok(ui.nodes.some((node) => node.title === 'Export Markdown'));
  ui.cleanup();
  const again = await mount(t, { data: ui.data });
  await again.nodes.find((node) => node.textContent === 'Retry save').onclick();
  assert.equal(ui.data.meetings.length, 1);
  assert.match(again.note.textContent, /saved locally/i);
});

test('teardown during recognition discards the result and stops the second decode', async (t) => {
  const ui = await mount(t);
  const response = Promise.withResolvers();
  let calls = 0;
  ui.bridge.transcribe = () => {
    calls++;
    return response.promise;
  };
  await ui.click();
  ui.buffer();
  const stop = ui.click();
  await settle();
  ui.cleanup();
  response.resolve({ segments: [{ startMs: 0, endMs: 20, text: 'obsolete' }] });
  await stop;
  assert.equal(calls, 1);
  assert.equal(ui.data.meetings.length, 0);
  assert.ok(ui.events.includes('speech.abort'));
});

test('unknown helper shutdown is clearly reported even if the microphone produced a transcript', async (t) => {
  const ui = await mount(t);
  ui.bridge.stopMeetingLoopback = async () => ({ stopped: false, error: 'timeout' });
  await ui.click();
  ui.buffer();
  await ui.click();
  assert.match(ui.note.textContent, /could not confirm system audio stopped/i);
  assert.ok(ui.events.some((message) => message.includes('Quit Voxa')));
  assert.deepEqual(
    ui.data.meetings[0].segments.map((segment) => segment.speaker),
    ['You'],
  );
});

test('a rejected system stop still drains the mic and reports the unconfirmed stop', async (t) => {
  const ui = await mount(t);
  ui.bridge.stopMeetingLoopback = async () => {
    throw Error('No response from capture helper');
  };
  await ui.click();
  ui.buffer();
  await ui.click();
  assert.ok(ui.events.includes('mic.stop'));
  assert.match(ui.note.textContent, /could not confirm system audio stopped/i);
  assert.equal(ui.data.meetings[0].segments[0].speaker, 'You');
  assert.match(ui.data.meetings[0].warning, /quit voxa/i);
  assert.equal(ui.states.at(-1).phase, 'idle');
});

test('normal silence never creates a saved meeting or reports a transcription failure', async (t) => {
  const ui = await mount(t);
  ui.bridge.transcribe = async () => ({ text: '', segments: [] });
  await ui.click();
  ui.buffer();
  await ui.click();
  assert.equal(ui.data.meetings.length, 0);
  assert.match(ui.note.textContent, /no speech/i);
  assert.doesNotMatch(ui.note.textContent, /saved|could not transcribe/i);
  assert.deepEqual(ui.stops, ui.starts);
});

test('a failed summary leaves a usable transcript and an explicit warning', async (t) => {
  const ui = await mount(t);
  ui.bridge.summarizeMeeting = async () => {
    throw Error('summary failed');
  };
  await ui.click();
  ui.buffer();
  await ui.click();
  assert.ok(ui.data.meetings[0].segments.length);
  assert.match(ui.note.textContent, /summary unavailable/i);
});

test('preload subscriptions remove their own wrapped listener without affecting other consumers', () => {
  const ipcRenderer = new EventEmitter();
  let bridge;
  const contextBridge = {
    exposeInMainWorld: (_, api) => {
      bridge = api;
    },
  };
  runInNewContext(readFileSync(new URL('../desktop/preload.cjs', import.meta.url), 'utf8'), {
    require: () => ({ ipcRenderer, contextBridge }),
    location: { pathname: '/index.html' },
  });
  const first = bridge.onMeetingLevel(() => assert.fail());
  let calls = 0;
  const second = bridge.onMeetingLevel(() => calls++);
  assert.equal(first(), undefined);
  first();
  ipcRenderer.emit('meeting-level', {}, { id: 1, level: 1 });
  second();
  assert.equal(calls, 1);
  assert.equal(ipcRenderer.listenerCount('meeting-level'), 0);
});
