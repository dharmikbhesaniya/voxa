import { record, microphones, decodeFile } from './audio.mjs';
import { createShortcut, keyLabel, volumeKeys } from './shortcut.mjs';
import { commands, transformText } from './intelligence.mjs';
import {
  initialData,
  historyEntry,
  models,
  styles,
  prune,
  count,
  speechOptions,
  transcript,
  correction,
  editSelection,
  extractTriggerEnter,
} from './session.mjs';
import { languages } from './languages.mjs';
import { renderLibrary } from './library.mjs';
import { renderMeetings } from './meetings.mjs';
import { renderSettings } from './settings.mjs';
import { icon } from './icons.mjs';
import { installDropdowns } from './dropdown.mjs';
import {
  $,
  menu,
  labels,
  options,
  toast,
  explain,
  ask,
  dialog,
  para,
  field,
  wave,
  playCue,
} from './ui.mjs';

const bridge = window.voxa;
const editor = $('text');
const draw = wave($('wave'));
const shortcut = createShortcut({ start: begin, stop: finish, cancel: abort });
let system,
  data,
  cfg,
  refreshLogin,
  cleanupSettings,
  page = 'home',
  context = '',
  ready = false,
  meeting = null,
  operation = null;
let undoStack = [],
  lastFailedAudio = null,
  baseline = '',
  debounce,
  tick;
function clearFailedAudio() {
  if (lastFailedAudio) {
    lastFailedAudio.fill(0);
    lastFailedAudio = null;
  }
  const node = $('retry');
  if (node) {
    node.hidden = true;
    node.replaceChildren();
  }
}
function offerRetry(samples) {
  clearFailedAudio();
  lastFailedAudio = samples.slice();
  const node = $('retry');
  if (!node) return;
  node.replaceChildren();
  const msg = document.createElement('span');
  msg.textContent = 'Last recording could not be transcribed. Kept in memory only.';
  const actions = document.createElement('div');
  actions.className = 'flex';
  const retryBtn = document.createElement('button');
  retryBtn.className = 'btn';
  retryBtn.textContent = 'Retry';
  retryBtn.onclick = async () => {
    if (!lastFailedAudio || operation) return;
    const copy = lastFailedAudio.slice();
    clearFailedAudio();
    const job = task('process', 'Retrying transcription', 'Press Esc to cancel', 'button');
    try {
      await processAudio(job, copy);
    } catch (error) {
      problem(job, error);
    }
  };
  const discardBtn = document.createElement('button');
  discardBtn.className = 'btn flat';
  discardBtn.textContent = 'Discard';
  discardBtn.onclick = clearFailedAudio;
  actions.append(retryBtn, discardBtn);
  node.append(msg, actions);
  node.hidden = false;
}
window.addEventListener('beforeunload', () => {
  meeting?.cancel();
  clearFailedAudio();
});
const isWindows = () => system.platform === 'win32';
const isMac = () => system.platform === 'darwin';
const macLabel = () => keyLabel(cfg.macKey, cfg.macCustomShortcut);
const macHasShortcut = () =>
  cfg.macKey !== 'Off' && (cfg.macKey !== 'Custom' || !!cfg.macCustomShortcut);
const macHandsFreeOn = () =>
  macHasShortcut() && cfg.macHandsFree !== false && !Object.hasOwn(volumeKeys, cfg.macKey);
const macHints = {
  error: 'The Mac shortcut could not start. Reopen Voxa or use the microphone button.',
  microphone: 'Allow Microphone access in System Settings → Privacy & Security, then try again.',
  accessibility:
    'Enable Voxa under System Settings → Privacy & Security → Accessibility. Reopen Voxa if needed.',
  get ready() {
    if (cfg.macKey === 'Off') return 'The shortcut key is off. You can still use the microphone button.';
    if (cfg.macKey === 'Custom' && !cfg.macCustomShortcut)
      return 'Record a custom shortcut in Settings or use the microphone button.';
    const label = macLabel();
    const tail = cfg.macFn ? ' to insert at the cursor.' : ' to dictate into Voxa.';
    if (Object.hasOwn(volumeKeys, cfg.macKey))
      return 'Hold ' + label + ' in a text field and release' + tail;
    return macHandsFreeOn()
      ? 'Hold ' + label + ' to dictate, or double-tap for hands-free' + tail
      : 'Hold ' + label + ' to dictate and release' + tail;
  },
  off: 'Choose a shortcut above to enable insertion into other apps.',
};
const macInsertHint = () => {
  if (!cfg.macFn)
    return 'Enable to insert dictated text directly into other apps. Leave off to keep text in Voxa.';
  if (system.macStatus === 'ready')
    return 'Active. Control + Command + V repeats your last transcript using the selected paste method.';
  return macHints[system.macStatus] || macHints.off;
};
function updateMacStatus(status) {
  const changed = system.macStatus !== status;
  system.macStatus = status;
  const setup = $('mac-setup');
  setup.hidden = !isMac() || !macHasShortcut() || status === 'ready' || page !== 'home';
  setup.textContent = cfg.macFn ? 'Check permissions' : 'Enable ' + macLabel() + ' dictation';
  setup.title = macHints[status] || '';
  if ($('setting-macFn-hint')) $('setting-macFn-hint').textContent = macInsertHint();
  if (changed && status === 'ready' && macHasShortcut())
    toast(
      Object.hasOwn(volumeKeys, cfg.macKey)
        ? 'Hold ' + macLabel() + ' in a text field to try dictation.'
        : macHandsFreeOn()
          ? 'Hold ' + macLabel() + ' to talk, or double-tap for hands-free.'
          : 'Hold ' + macLabel() + ' to dictate and release to finish.',
    );
  idleUI();
}
async function configureMac(value) {
  if (value) {
    const label = macHasShortcut() ? macLabel() : 'your shortcut key';
    const proceed = await dialog(
      'Dictate in other apps',
      [
        para(
          cfg.macKey === 'Fn' ||
            cfg.macKey === 'FnOption' ||
            (cfg.macKey === 'Custom' && cfg.macCustomShortcut?.modifiers?.fn)
            ? 'In System Settings → Keyboard, set “Press 🌐 key to” to “Do Nothing”. Hold ' +
                label +
                (macHandsFreeOn()
                  ? ' to record, or double-tap for hands-free.'
                  : ' to record and release.')
            : Object.hasOwn(volumeKeys, cfg.macKey)
              ? 'Hold ' + label + ' alone until Listening appears. Speak, then release to finish.'
              : 'Hold ' +
                label +
                (macHandsFreeOn()
                  ? ' to record, or double-tap for hands-free.'
                  : ' to record and release.'),
        ),
        para(
          'Allow Microphone to record speech. Allow Accessibility to insert text in the original field without using your clipboard.',
        ),
        para(
          'In Privacy & Security, enable Voxa Local for both permissions. When running from source, look for Electron.',
        ),
      ],
      'Allow access',
    );
    if (!proceed) return;
    await bridge.setupMac();
  }
  const previous = cfg.macFn;
  cfg.macFn = value;
  if (!(await save())) cfg.macFn = previous;
  updateMacStatus(system.macStatus);
  if (value && cfg.macFn && macHasShortcut() && system.macStatus !== 'ready')
    toast(macHints[system.macStatus]);
}

function uiNotice() {
  $('warning').textContent =
    system.warning ||
    (!system.secure
      ? 'Secure storage is unavailable. Your settings and notes will last only until you quit Voxa.'
      : '');
  $('warning').hidden = !$('warning').textContent;
}
async function save() {
  try {
    prune(data);
    await bridge.save(data);
    return true;
  } catch (err) {
    toast(explain(err));
    return false;
  }
}
async function reset() {
  if (await bridge.reset()) window.location.reload();
}
async function bind() {
  Object.assign(system, await bridge.bind(cfg.key, cfg.selection));
  if (!system.connected && cfg.key !== 'Off') toast('Shortcut unavailable. Try another key.');
  idleUI();
}
function open(text) {
  commit(text);
  go('home');
}
// The Meetings view owns its recorder. Mirror the session here so shortcuts,
// Escape, the menu bar and lock-screen cancellation share one busy state.
function onMeetingState(phase, cancel, id) {
  if (phase === 'idle') {
    if (meeting?.id !== id) return;
    meeting = null;
    shortcut.reset();
    bridge.indicate('', id);
    return;
  }
  meeting = { phase, cancel, id };
  const state = { starting: 'starting', recording: 'listening', processing: 'working' }[phase];
  bridge.indicate(state, id);
}
function go(next) {
  if (meeting && meeting.phase !== 'starting') {
    toast('Stop or cancel the meeting before leaving this page.');
    return;
  }
  if (operation && next !== 'home') {
    toast('Finish or cancel the current operation first.');
    return;
  }
  if (!Object.hasOwn(labels, next)) return;
  cleanupSettings?.();
  cleanupSettings = undefined;
  page = next;
  $('mac-setup').hidden =
    !isMac() || !macHasShortcut() || system.macStatus === 'ready' || page !== 'home';
  document.querySelector('h1').textContent = labels[page][0];
  document.querySelectorAll('[data-page]').forEach((b) => {
    if (b.dataset.page === page) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('home').hidden = page !== 'home';
  $('view').hidden = page === 'home';
  $('view').replaceChildren();
  document.querySelector('main').scrollTop = 0;
  const api = { data, icon, save, open, go, toast, exportFile: bridge.export, confirm: ask };
  refreshLogin = undefined;
  if (page === 'settings') {
    const mounted = renderSettings($('view'), {
      ...api,
      system,
      styles,
      models,
      microphones,
      load,
      reset,
      bind,
      configureMac,
      macHints,
      macInsertHint,
      login: bridge.login,
      pauseMac: bridge.pauseMac,
      readMacModifiers: bridge.readMacModifiers,
      refreshMac: () => updateMacStatus(system.macStatus),
      ollama: bridge.models,
    });
    refreshLogin = mounted.refreshLogin;
    cleanupSettings = mounted.cleanup;
  } else if (page === 'meetings') {
    cleanupSettings = renderMeetings($('view'), {
      ...api,
      bridge,
      system,
      onMeetingState,
      ready: () => ready && !operation,
    });
  } else if (page === 'home') {
    if (!operation) idleUI();
    draw();
  } else renderLibrary(page, $('view'), api);
}
function setTalk(svg, label) {
  $('talk').innerHTML = icon(svg);
  $('talk').setAttribute('aria-label', label);
  $('talk').title = label;
  $('talk').disabled = false;
}
function updateButtons() {
  const empty = !editor.value.trim();
  $('words').textContent = count(editor.value).toLocaleString() + ' words';
  for (const id of ['edit', 'note', 'copy', 'download']) $(id).disabled = !!operation || empty;
  $('clear').disabled = !!operation || !editor.value;
  $('undo').disabled = !!operation || !undoStack.length;
  for (const id of [
    'style',
    'language',
    'input',
    'append',
    'import',
    'context',
    'model',
    'help',
    'mac-setup',
  ])
    $(id).disabled = !!operation;
  editor.readOnly = !!operation;
}
function modelLabel() {
  $('modelname').textContent = 'Whisper ' + models[cfg.model].split(' · ')[0];
  $('modelstate').textContent = ready
    ? 'Ready offline'
    : operation?.type === 'load'
      ? 'Checking files…'
      : 'Setup needed';
  $('modelstate').classList.toggle('ready', ready);
}
function idleUI() {
  if (!cfg || operation) return;
  modelLabel();
  $('progress').hidden = true;
  $('talk').classList.remove('recording');
  $('language').value = cfg.language;
  $('style').value = cfg.style;
  $('append').checked = cfg.append;
  $('inputname').textContent = cfg.deviceId ? 'Selected microphone' : 'Default microphone';
  if (cfg.deviceId)
    microphones()
      .then((list) => {
        $('inputname').textContent =
          list.find((x) => x.id === cfg.deviceId)?.label || 'Check microphone';
      })
      .catch(() => {});
  if (ready) {
    setTalk('mic', 'Start recording');
    $('state').textContent = 'Ready to dictate';
    $('hint').textContent = 'Click the microphone to start';
    if (isMac()) {
      if (cfg.macKey === 'Off') {
        $('hint').textContent = 'Click the microphone to start';
      } else if (cfg.macKey === 'Custom' && !cfg.macCustomShortcut) {
        $('hint').textContent = 'Record a custom shortcut in Settings or click the microphone';
      } else if (system.macStatus !== 'ready') {
        $('hint').textContent = macHints[system.macStatus];
      } else {
        $('hint').textContent = 'Hold ';
        const key = document.createElement('kbd');
        key.textContent = macLabel();
        $('hint').append(
          key,
          Object.hasOwn(volumeKeys, cfg.macKey)
            ? ' in a text field, then release to finish'
            : macHandsFreeOn()
              ? ' to talk or double-tap for hands-free'
              : ' to talk, then release to finish',
        );
      }
    } else if (system.connected) {
      $('hint').textContent = isWindows() ? 'Hold ' : 'Press ';
      const key = document.createElement('kbd');
      key.textContent = keyLabel(cfg.key);
      $('hint').append(
        key,
        isWindows()
          ? Object.hasOwn(volumeKeys, cfg.key)
            ? ' in a text field, then release to finish'
            : ' to talk or double-tap for hands-free'
          : ' to start and stop hands-free',
      );
    }
  } else {
    setTalk('download', 'Download ' + $('modelname').textContent);
    $('state').textContent = 'Download ' + $('modelname').textContent;
    $('hint').textContent =
      models[cfg.model].split(' · ')[1] + ' from Hugging Face · Works offline after setup';
  }
  updateButtons();
}
function task(type, title, hint, source = 'button') {
  const job = { type, source, controller: new AbortController() };
  operation = job;
  go('home');
  $('state').textContent = title;
  $('hint').textContent = hint;
  setTalk('x', 'Cancel');
  $('progress').hidden = true;
  updateButtons();
  return job;
}
function done(job) {
  if (operation !== job) return;
  clearInterval(tick);
  operation = null;
  draw();
  shortcut.reset();
  bridge.indicate('');
  idleUI();
}
function abort() {
  if (meeting) {
    meeting.cancel();
    return;
  }
  const job = operation;
  if (!job) return;
  job.controller.abort();
  job.recorder?.cancel();
  bridge.abort();
  done(job);
  toast('Cancelled');
}
function problem(job, error) {
  if (operation !== job) return;
  job.controller.abort();
  job.recorder?.cancel();
  done(job);
  bridge.show();
  toast(explain(error));
}
async function load(download = false) {
  if (operation) return;
  ready = false;
  const job = task('load', 'Checking Whisper', 'Looking for local model files');
  modelLabel();
  try {
    await bridge.load(cfg.model, download);
    if (operation === job) ready = true;
  } catch (err) {
    if (operation === job && (download || !explain(err).includes('missing or incomplete')))
      toast(explain(err));
  } finally {
    done(job);
  }
}
function validStart() {
  if (!data || operation || meeting || $('modal').open || document.querySelector('dialog[open]'))
    return false;
  if (!ready) {
    bridge.show();
    go('home');
    toast('Download a speech model first.');
    return false;
  }
  return true;
}
function begin() {
  return startCapture('key');
}
async function startCapture(source, target) {
  if (!validStart()) {
    if (source === 'fn' || source === 'fn-locked') bridge.ignoreMac();
    shortcut.reset();
    return;
  }
  const job = task('mic', 'Starting microphone', 'Press Esc to cancel', source);
  if (source === 'fn' || source === 'fn-locked') job.target = target;
  const signal = job.controller.signal;
  bridge.indicate('starting');
  try {
    if (source === 'key' || source === 'command' || source === 'volume') {
      job.target = await bridge.target();
      signal.throwIfAborted();
      if (source === 'volume' && !job.target?.id) {
        done(job);
        return;
      }
      if (source === 'command') {
        job.selected = job.target.id ? await bridge.selection(job.target.id) : '';
        if (!job.selected) throw new Error('Select text in a supported field first.');
      }
    }
    signal.throwIfAborted();
    if (!(await bridge.mic())) throw new Error('Allow microphone access in system settings.');
    signal.throwIfAborted();
    const recorder = await record({
      deviceId: cfg.deviceId,
      whisperMode: cfg.whisperMode === true,
      signal,
      onLevel: draw,
      onLimit: () => finish(),
      onError: (error) => problem(job, error),
    });
    if (signal.aborted) {
      recorder.cancel();
      return;
    }
    job.recorder = recorder;
    if (cfg.soundCues !== false) playCue('start');
    bridge.indicate(source === 'fn-locked' ? 'locked' : 'listening');
    const started = performance.now();
    let warnedOneMin = false;
    setTalk('square', 'Stop recording');
    $('talk').classList.add('recording');
    $('state').textContent = source === 'command' ? 'Speak an editing command' : 'Listening…';
    const clock = () => {
      const elapsed = Math.floor((performance.now() - started) / 1000);
      if (!warnedOneMin && elapsed >= 1140) {
        warnedOneMin = true;
        toast('1 minute remaining in this recording session.');
        if (cfg.soundCues !== false) playCue('stop');
      }
      const action =
        source === 'fn' || source === 'volume'
          ? 'Release ' + (source === 'fn' ? macLabel() : keyLabel(cfg.key)) + ' to finish'
          : source === 'fn-locked'
            ? 'Tap ' + macLabel() + ' or click stop'
            : source === 'command' || shortcut.mode === 'locked'
              ? 'Tap ' + cfg.key + ' or click stop'
              : source === 'key'
                ? 'Release ' + cfg.key + ' to finish'
                : 'Click stop to finish';
      $('hint').textContent =
        Math.floor(elapsed / 60) +
        ':' +
        String(elapsed % 60).padStart(2, '0') +
        '  ·  ' +
        action +
        '  ·  Esc cancels';
    };
    tick = setInterval(clock, 300);
    clock();
  } catch (error) {
    problem(job, error);
  }
}
async function finish() {
  const job = operation;
  if (job?.type !== 'mic') return;
  if (!job.recorder) {
    if (job.source === 'fn' || job.source === 'fn-locked' || job.source === 'volume') {
      job.controller.abort();
      done(job);
      return;
    }
    problem(job, new Error('Wait for the microphone to start before releasing.'));
    return;
  }
  clearInterval(tick);
  shortcut.reset();
  job.type = 'process';
  if (cfg.soundCues !== false) playCue('stop');
  draw();
  bridge.indicate('working');
  $('state').textContent = 'Transcribing locally';
  $('hint').textContent = 'Press Esc to cancel';
  $('talk').classList.remove('recording');
  setTalk('x', 'Cancel');
  try {
    await processAudio(job, await job.recorder.stop());
  } catch (err) {
    problem(job, err);
  }
}
async function processAudio(job, samples) {
  const signal = job.controller.signal;
  const duration = samples.length / 16000;
  const command = job.source === 'command';
  const backup = command ? null : samples.slice();
  const appInfo = job.target?.app
    ? {
        app: job.target.app,
        bundleId: job.target.bundleId || '',
        domain: job.target.domain || '',
      }
    : '';
  let raw;
  let speechSegments = null;
  try {
    signal.throwIfAborted();
    const res = await bridge.transcribe(samples, {
      ...speechOptions(data, context, command, appInfo),
      includeSegments: !command && cfg.autoParagraphs !== false,
    });
    if (res && typeof res === 'object' && typeof res.text === 'string') {
      raw = res.text;
      speechSegments = Array.isArray(res.segments) ? res.segments : null;
    } else {
      raw = res;
    }
  } catch (err) {
    if (backup && !signal.aborted) offerRetry(backup);
    throw err;
  } finally {
    samples.fill(0);
    if (backup) backup.fill(0);
  }
  clearFailedAudio();
  signal.throwIfAborted();
  if (!raw?.trim()) throw new Error('No speech detected. Try speaking closer to the microphone.');
  let { text, style } = command
    ? { text: job.selected, style: 'command' }
    : transcript(raw, data, appInfo, context, {
        segments: speechSegments,
        targetRole: job.target?.roleName || '',
      });
  const preAiText = command ? undefined : text;
  let aiEdited = false;
  let caution = '';
  if (
    !command &&
    !cfg.translate &&
    ((cfg.language === 'hi' && !/\p{Script=Devanagari}/u.test(raw)) ||
      (cfg.language === 'gu' && !/\p{Script=Gujarati}/u.test(raw)))
  ) {
    caution = 'Check the script before copying. Try a larger model for this language.';
  }
  if (command) {
    $('state').textContent = 'Applying your command';
    job.selected = '';
    const edited = await editSelection(text, raw, cfg, context, bridge.rewrite);
    aiEdited = edited !== text;
    text = edited;
  } else if (style !== 'verbatim' && cfg.autoRewrite && cfg.writer && cfg.custom.trim()) {
    $('state').textContent = 'Rewriting locally';
    try {
      const rewritten = await bridge.rewrite({
        model: cfg.writer,
        instruction: cfg.custom,
        text,
        context,
      });
      aiEdited = rewritten !== preAiText;
      text = rewritten;
    } catch (error) {
      caution = 'Showing basic formatting. ' + explain(error);
    }
  }
  signal.throwIfAborted();
  const fn = job.source === 'fn' || job.source === 'fn-locked';
  let pressEnter = false;
  if (!command && fn && cfg.macFn && cfg.macTriggerSubmit) {
    const triggered = extractTriggerEnter(raw, text, cfg);
    text = triggered.text;
    pressEnter = triggered.pressEnter;
  }
  if (!text && !pressEnter) throw new Error('Nothing left after formatting. Try Verbatim style.');
  if (text) {
    const separator = editor.value.endsWith('\n') || text.startsWith('\n') ? '' : '\n';
    const result =
      !command && cfg.append && editor.value.trim() ? editor.value + separator + text : text;
    if (result.length > editor.maxLength) {
      if (!(fn && cfg.macFn && job.target?.id)) {
        throw new Error(
          'This exceeds the editor limit. Save the current text and clear the editor first.',
        );
      }
      // Still insert into the external target even when the local scratchpad is full.
      caution = caution || 'Inserted externally. Clear the Voxa scratchpad to keep appending.';
    } else {
      commit(result);
    }
  }
  const time = Date.now();
  if (isMac() && text && cfg.macFn && macHasShortcut()) bridge.setLastTranscript(text);
  if (text && cfg.history !== 'off') {
    data.history.unshift(
      historyEntry({ time, text, seconds: duration, style, aiEdited, rawText: preAiText }),
    );
  }
  if (cfg.stats) data.stats.unshift({ time, seconds: duration, words: count(raw) });
  const outside =
    job.source === 'key' || job.source === 'volume' || command || job.source === 'toggle' || fn;
  let pasted = false;
  if (fn && cfg.macFn && job.target?.id) {
    pasted = await bridge.insertMac(job.target.id, text, { pressEnter });
  } else if (!fn && outside && cfg.paste && job.target?.id && !caution) {
    // No automatic Enter. Multiline content can execute in terminals even without Enter.
    if (
      !/^(?:pwsh|powershell|cmd|windowsterminal|mintty|conhost|wezterm-gui|alacritty|openconsole|wsl|putty|ssh)$/i.test(
        job.target.app,
      )
    ) {
      pasted = await bridge.paste(job.target.id, text);
    }
  }
  if (cfg.history !== 'off' || cfg.stats) await save();
  if (operation !== job) return;
  if (outside && !pasted) bridge.show();
  done(job);
  if (pasted && cfg.soundCues !== false) playCue('done');
  else if (!pasted && outside && cfg.soundCues !== false) playCue('error');
  if (caution) toast(caution);
  else if (pasted)
    toast(
      pressEnter
        ? text
          ? 'Inserted and pressed Enter in ' + job.target.app
          : 'Pressed Enter in ' + job.target.app
        : 'Inserted into ' + job.target.app,
    );
  else if (fn || (outside && cfg.paste))
    toast(
      job.target?.id
        ? 'Text saved in Voxa. Could not insert into ' + job.target.app + '.'
        : 'Text saved in Voxa. No active text input was focused.',
    );
}
function onShortcut(type) {
  if (meeting) {
    if (type === 'cancel') abort();
    else if (type?.type === 'fn-down') bridge.ignoreMac();
    return;
  }
  if (type === 'hold-up') {
    if (operation?.source === 'volume') finish();
    return;
  }
  if (type === 'hold-down') {
    if (isWindows() && Object.hasOwn(volumeKeys, cfg.key) && !operation) startCapture('volume');
    return;
  }
  if (type === 'fn-up') {
    if (operation?.source === 'fn' || operation?.source === 'fn-locked') finish();
    return;
  }
  if (type?.type === 'fn-down') {
    if (isMac() && macHasShortcut() && !operation)
      startCapture(type.mode === 'locked' ? 'fn-locked' : 'fn', type.target);
    else bridge.ignoreMac();
    return;
  }
  if (type === 'cancel') {
    abort();
    return;
  }
  if (!data || document.querySelector('dialog[open]')) return;
  if (type === 'up') {
    shortcut.up();
    return;
  }
  if (operation && operation.type !== 'mic') return;
  if (operation && operation.source !== 'key') {
    if (type === 'down' || type === 'toggle') finish();
    return;
  }
  if (type === 'down') shortcut.down();
  if (type === 'toggle') operation ? finish() : startCapture('toggle');
  if (type === 'command' && !operation) startCapture('command');
}
function commit(value) {
  if (editor.value !== value) {
    undoStack.push(editor.value);
    if (undoStack.length > 25) undoStack.shift();
  }
  editor.value = value;
  baseline = value;
  editor.scrollTop = editor.scrollHeight;
  $('learn').hidden = true;
  updateButtons();
}
function learn() {
  const pair = correction(baseline, editor.value);
  const node = $('learn');
  node.hidden = !pair || !!operation || cfg.style === 'verbatim';
  if (node.hidden) return;
  node.replaceChildren();
  const description = document.createElement('span');
  description.textContent = 'Remember “' + pair.from + '” as “' + pair.to + '”?';
  const add = document.createElement('button');
  add.className = 'btn';
  add.textContent = 'Add to dictionary';
  add.onclick = async () => {
    const previous = data.dictionary;
    const rest = previous.filter((item) => item.from.toLowerCase() !== pair.from.toLowerCase());
    if (data.snippets.some((s) => s.from.toLowerCase() === pair.from.toLowerCase())) {
      toast('That phrase already triggers a snippet.');
      return;
    }
    if (rest.length >= 1000) {
      toast('Dictionary is full. Remove a term first.');
      return;
    }
    data.dictionary = [pair, ...rest];
    if (await save()) {
      node.hidden = true;
      toast('Dictionary updated');
      baseline = editor.value;
    } else data.dictionary = previous;
  };
  node.append(description, add);
}
async function transform() {
  const a = editor.selectionStart,
    b = editor.selectionEnd;
  const selected = a !== b;
  const start = selected ? a : 0,
    end = selected ? b : editor.value.length;
  const text = editor.value.slice(start, end);
  const choice = field('Action', 'select');
  const manual = [...commands, 'Format with current style'];
  const ai = [
    'Summarize',
    'Meeting notes',
    'Draft a reply',
    'Shorten',
    'Translate',
    'Custom instruction',
  ];
  options(
    choice.input,
    [...manual, ...ai].map((c) => [c, c + (ai.includes(c) ? ' · Ollama' : '')]),
    'Clean up',
  );
  const extra = field('Instruction', 'textarea', cfg.custom);
  const note = para('');
  const refresh = () => {
    const option = choice.input.value;
    extra.group.hidden = !['Translate', 'Custom instruction'].includes(option);
    if (option === 'Translate') extra.input.value = 'Translate to English.';
    if (option === 'Custom instruction') extra.input.value = cfg.custom;
    note.textContent = ai.includes(option)
      ? cfg.writer
        ? 'Use ' + cfg.writer + ' on this device.'
        : 'Choose a local Ollama model in Settings for this action.'
      : 'Runs locally without a writing model.';
  };
  choice.input.onchange = refresh;
  refresh();
  if (
    !(await dialog(
      selected ? 'Edit selection' : 'Rewrite text',
      [choice.group, extra.group, note],
      'Apply',
    ))
  )
    return;
  const option = choice.input.value;
  if (ai.includes(option) && !cfg.writer) {
    go('settings');
    toast('Connect a local Ollama model first.');
    return;
  }
  const job = task('rewrite', 'Rewriting locally', 'Press Esc to cancel');
  try {
    const prompts = {
      Summarize: 'Summarize this text concisely.',
      'Meeting notes':
        'Write concise meeting notes with headings for summary, decisions and action items. Preserve owners and due dates if stated.',
      Shorten: 'Shorten this text without losing details.',
      'Draft a reply': 'Write a short, helpful reply. Do not invent commitments.',
    };
    const modified =
      option === 'Format with current style'
        ? transcript(text, data, '', context).text
        : ai.includes(option)
          ? await bridge.rewrite({
              text,
              context,
              model: cfg.writer,
              instruction: prompts[option] || extra.input.value,
            })
          : transformText(text, option);
    if (operation !== job) return;
    commit(editor.value.slice(0, start) + modified + editor.value.slice(end));
    done(job);
    toast('Applied. Use Undo to revert.');
  } catch (error) {
    problem(job, error);
  }
}
async function configureInput() {
  const devices = await microphones();
  const select = field('Input device', 'select');
  options(select.input, [['', 'System default'], ...devices.map((d) => [d.id, d.label])], cfg.deviceId);
  if (
    await dialog(
      'Microphone',
      [
        select.group,
        para(
          'Record once to let your system show microphone names. Voxa records only while you dictate.',
        ),
      ],
      'Save',
    )
  ) {
    cfg.deviceId = select.input.value;
    idleUI();
    await save();
  }
}
async function help() {
  const key = isMac()
    ? macHasShortcut()
      ? macLabel()
      : 'the record button'
    : system.connected
      ? keyLabel(cfg.key)
      : 'the record button';
  await dialog(
    'How to use Voxa',
    [
      para(
        isMac() && macHasShortcut()
          ? Object.hasOwn(volumeKeys, cfg.macKey)
            ? 'Hold ' +
              key +
              ' in a supported text field until Listening appears. Speak and release. A short press adjusts volume.'
            : macHandsFreeOn()
              ? 'Hold ' +
                key +
                ' to dictate and release to finish. Double-tap ' +
                key +
                ' for hands-free recording, then tap once to stop.'
              : 'Hold ' + key + ' to dictate and release to finish.'
          : isWindows() && system.connected
            ? Object.hasOwn(volumeKeys, cfg.key)
              ? 'Hold ' +
                key +
                ' in a supported text field until Listening appears. Speak and release. A short press adjusts volume.'
              : 'Hold ' + key + ' to dictate. Double-tap to lock, then tap once to stop.'
            : 'Use ' + key + ' to start and stop recording.',
      ),
      para('Esc cancels recording. Each session lasts up to 20 minutes.'),
      ...(isMac()
        ? [
            para(
              'Enable Dictate in other apps in Settings to insert directly into active text fields (direct Accessibility for native apps, safe transient Cmd + V with clipboard restore for Electron and web apps). End speech with a trigger keyword like “enter” to submit automatically.',
            ),
          ]
        : []),
      para(
        'Try “new line”, “new paragraph”, “coffee at two, actually three” or “one apples two pears”. Verbatim preserves the speech model output.',
      ),
      para(
        'Select text in the editor and choose Rewrite. Windows selection commands can be enabled separately in Settings.',
      ),
      para('Closing the window hides Voxa. Choose Quit Voxa from the tray or menu bar to exit.'),
      ...(isMac() || isWindows()
        ? [para('Turn on Start at login in Settings to keep Voxa available after you sign in.')]
        : []),
    ],
    'Got it',
    '',
  );
}
function wire() {
  menu();
  installDropdowns();
  window.addEventListener('focus', () => refreshLogin?.());
  if (isMac()) {
    $('mac-setup').onclick = () => configureMac(true);
    bridge.onMacStatus(updateMacStatus);
    updateMacStatus(system.macStatus);
  }
  options($('style'), Object.entries(styles), cfg.style);
  options(
    $('language'),
    languages.map((l) => [l.code, l.name]),
    cfg.language,
  );
  for (const b of document.querySelectorAll('[data-page]')) b.onclick = () => go(b.dataset.page);
  $('talk').onclick = () => {
    if (operation?.type === 'mic') finish();
    else if (operation) abort();
    else if (!ready) load(true);
    else startCapture('button');
  };
  $('model').onclick = () => go('settings');
  $('input').onclick = configureInput;
  $('help').onclick = help;
  $('append').onchange = () => {
    cfg.append = $('append').checked;
    save();
  };
  for (const key of ['language', 'style'])
    $(key).onchange = () => {
      cfg[key] = $(key).value;
      save();
    };
  $('context').onclick = async () => {
    const hints = field('Names, words or code identifiers', 'textarea', context, 8192);
    if (
      await dialog(
        'Session context',
        [
          hints.group,
          para(
            'Give Whisper spelling hints and restore identifiers like userProfile. Hints are also used for local AI edits and discarded when you quit.',
          ),
        ],
        'Apply',
      )
    ) {
      context = hints.input.value.trim();
      $('contextLabel').textContent = context ? 'Context active' : 'Context';
    }
  };
  editor.oninput = () => {
    updateButtons();
    clearTimeout(debounce);
    debounce = setTimeout(learn, 650);
  };
  $('undo').onclick = () => {
    if (!undoStack.length) return;
    editor.value = undoStack.pop();
    baseline = editor.value;
    editor.scrollTop = editor.scrollHeight;
    $('learn').hidden = true;
    updateButtons();
  };
  $('clear').onclick = () => commit('');
  $('copy').onclick = async () => {
    await bridge.copy(editor.value);
    toast('Copied to clipboard');
  };
  $('download').onclick = async () => {
    if (await bridge.export(editor.value, 'txt')) toast('Text exported');
  };
  $('edit').onclick = transform;
  $('note').onclick = async () => {
    data.notes.unshift({ time: Date.now(), text: editor.value });
    if (await save()) toast(system.secure ? 'Saved in Notes' : 'Saved for this session');
    else data.notes.shift();
  };
  $('import').onclick = () => {
    if (!ready) return toast('Download a speech model before importing audio.');
    $('file').click();
  };
  $('file').onchange = async () => {
    const file = $('file').files[0];
    $('file').value = '';
    if (!file || operation) return;
    const job = task('process', 'Reading audio', 'Press Esc to cancel');
    try {
      await processAudio(job, await decodeFile(file));
    } catch (error) {
      problem(job, error);
    }
  };
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (operation || meeting)) abort();
  });
  bridge.onError((message) => {
    system.connected = false;
    toast(message);
    idleUI();
  });
  bridge.onShortcut(onShortcut);
  bridge.onProgress(({ message, percent }) => {
    if (!operation) return;
    $('state').textContent = message;
    $('progress').hidden = false;
    $('progress').value = percent;
    $('hint').textContent = Math.floor(percent) + '% · Esc to cancel';
  });
}
async function boot() {
  system = await bridge.init();
  data = initialData(system.data);
  cfg = data.settings;
  wire();
  uiNotice();
  if (prune(data)) await save();
  setInterval(() => {
    if (prune(data)) {
      save();
      if (page === 'history') go(page);
    }
  }, 60000);
  await load(false);
}
window.addEventListener('unhandledrejection', (e) => toast(explain(e.reason)));
boot().catch((error) => {
  $('state').textContent = 'Voxa could not start';
  $('hint').textContent = explain(error);
});
