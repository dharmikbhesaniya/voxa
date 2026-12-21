import {
  formatCustomShortcut,
  MAC_KEY_CODES,
  macKeys,
  normalizeCustomShortcut,
  volumeKeys,
} from './shortcut.mjs';

// All user-provided values go through textContent or native control properties.
function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function choices(select, names, value) {
  select.replaceChildren();
  for (const [key, label] of Object.entries(names)) select.add(new Option(label, key));
  select.value = value;
}

export function renderSettings(container, api) {
  const { data, system, toast } = api;
  const settings = data.settings;
  const windows = system.platform === 'win32';
  const mac = system.platform === 'darwin';
  const root = element('div', '', 'settings');
  container.replaceChildren(root);

  function section(id, label, icon) {
    const card = element('section', '', 'card');
    card.id = id;
    const title = element('h3');
    title.innerHTML = api.icon(icon); // Bundled static SVG only.
    title.append(label);
    card.append(title);
    root.append(card);
    return card;
  }

  function row(card, label, description, control) {
    const line = element('div', '', 'row');
    const left = element('div');
    const title = element('strong', label);
    if (label.length > 30) {
      // Allow long executable names to wrap at the narrowest window size.
      title.textContent = label.replace(/(\S{25})/g, '$1\u200b');
    }
    const hint = element('p', description);
    left.append(title, hint);
    line.append(left);
    if (control) {
      line.append(control);
      if (control.matches('input,select,textarea')) {
        control.setAttribute('aria-label', label);
        if (control.id) {
          hint.id = control.id + '-hint';
          control.setAttribute('aria-describedby', hint.id);
        }
      }
    }
    card.append(line);
    return { line, left, hint, title };
  }

  function button(label, action, extra = '') {
    const btn = element('button', label, 'btn ' + extra);
    btn.type = 'button';
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await action();
      } catch (error) {
        toast(error.message);
      } finally {
        btn.disabled = false;
      }
    };
    return btn;
  }

  // Keep the controls in step with their underlying preferences even if the
  // encrypted store is unavailable or a destructive change is declined.
  function preference(card, key, label, hint, options, apply) {
    const input = element(options ? 'select' : 'input');
    input.id = 'setting-' + key;
    if (options) choices(input, options, settings[key]);
    else {
      input.type = 'checkbox';
      input.checked = settings[key];
    }
    const parts = row(card, label, hint, input);
    input.onchange = async () => {
      const previous = settings[key];
      const value = options ? input.value : input.checked;
      input.disabled = true;
      try {
        if (apply) await apply(value, previous);
        else {
          settings[key] = value;
          if (!(await api.save())) settings[key] = previous;
        }
      } catch (error) {
        toast(error.message);
      } finally {
        if (options) input.value = settings[key];
        else input.checked = settings[key];
        input.disabled = false;
      }
    };
    return { input, ...parts };
  }

  const speech = section('speech', 'Speech recognition', 'mic');
  preference(
    speech,
    'model',
    'Whisper model',
    'Tiny starts quickly. Larger models can improve accuracy but need more memory.',
    api.models,
    async (value) => {
      const prior = settings.model;
      const oldTranslate = settings.translate;
      settings.model = value;
      if (value === 'turbo') settings.translate = false;
      if (!(await api.save())) {
        settings.model = prior;
        settings.translate = oldTranslate;
        return;
      }
      updateTranslation();
      await api.load(false);
    },
  );
  row(
    speech,
    'Offline files',
    'Fetch the selected model from Hugging Face once. Audio stays on this computer.',
    button('Download model', () => api.load(true)),
  );
  const language = preference(speech, 'translate', 'Translate speech to English', '', null);
  function updateTranslation() {
    const turbo = settings.model === 'turbo';
    language.input.disabled = turbo;
    language.input.checked = !turbo && settings.translate;
    language.hint.textContent = turbo
      ? 'Switch to Tiny, Base or Small for translation.'
      : 'Output English text regardless of the language spoken.';
  }
  updateTranslation();
  preference(
    speech,
    'whisperMode',
    'Whisper mode',
    'Boosts quiet close-mic audio and lowers voice detection thresholds for soft speech.',
  );

  const micOptions = { '': 'System default' };
  if (settings.deviceId) micOptions[settings.deviceId] = 'Saved microphone';
  const mic = preference(
    speech,
    'deviceId',
    'Microphone',
    'Record once to grant access, then refresh to see device names.',
    micOptions,
  );
  mic.left.append(
    button(
      'Refresh inputs',
      async () => {
        const devices = await api.microphones();
        const next = Object.fromEntries(devices.filter((d) => d.id).map((d) => [d.id, d.label]));
        if (settings.deviceId && !Object.hasOwn(next, settings.deviceId))
          next[settings.deviceId] = 'Saved input unavailable';
        choices(mic.input, { '': 'System default', ...next }, settings.deviceId);
        if (!devices.length) toast('No inputs found. Check your microphone permissions.');
      },
      'flat',
    ),
  );

  const shortcuts = section('shortcuts', 'Shortcuts and insertion', 'keyboard');
  let refreshLogin, cleanupShortcuts;
  if (mac || windows) {
    // The OS owns this option. Opening settings never re-registers a disabled item.
    const launch = element('input');
    launch.type = 'checkbox';
    launch.id = 'setting-login';
    const { hint } = row(shortcuts, 'Start at login', '', launch);
    const refresh = (item) => {
      system.login = item;
      launch.checked = item.enabled || !!item.pending;
      launch.disabled = !item.available;
      hint.textContent =
        item.message ||
        'Start quietly in the ' +
          (mac ? 'menu bar' : 'system tray') +
          ' when you sign in. The microphone stays off until you dictate.';
    };
    let changing = false;
    async function login(value) {
      if (changing) return;
      changing = true;
      launch.disabled = true;
      try {
        refresh(await api.login(value));
      } catch (err) {
        refresh(system.login);
        toast(err.message);
      } finally {
        changing = false;
      }
    }
    refresh(system.login);
    launch.onchange = () => login(launch.checked);
    refreshLogin = () => login();
    refreshLogin();
  }
  if (mac) {
    const macOptions = { ...macKeys, Custom: 'Custom…', Off: 'Off' };
    const macActiveLabel = () =>
      settings.macKey === 'Custom'
        ? settings.macCustomShortcut?.label || 'your custom shortcut'
        : macKeys[settings.macKey] || settings.macKey;
    const macShortcut = preference(
      shortcuts,
      'macKey',
      'Shortcut key',
      '',
      macOptions,
      async (value, prior) => {
        stopRecording();
        settings.macKey = value;
        if (!(await api.save())) settings.macKey = prior;
        api.refreshMac();
        describeMacKey();
        syncCustomRow();
        syncHandsFree();
      },
    );

    const recorderWrap = element('div', '', 'shortcut-recorder');
    const badge = element('kbd', '', 'shortcut-badge');
    const recordBtn = element('button', 'Record', 'btn');
    recordBtn.type = 'button';
    const cancelBtn = element('button', 'Cancel', 'btn flat');
    cancelBtn.type = 'button';
    cancelBtn.hidden = true;
    recorderWrap.append(badge, recordBtn, cancelBtn);
    const customRow = row(shortcuts, 'Custom shortcut', '', recorderWrap);

    let recording = false;
    let pollTimer = null;
    let peakMods = null;
    let peakModCode = null;
    let sawMod = false;
    let sawMultipleMods = false;
    let modCountAt = 0;

    function resetBadge() {
      badge.classList.remove('listening');
      badge.textContent = settings.macCustomShortcut?.label || 'Not set';
    }
    function syncCustomRow() {
      customRow.line.hidden = settings.macKey !== 'Custom';
      if (!recording) {
        resetBadge();
        customRow.hint.textContent = settings.macCustomShortcut
          ? 'Click Record and press a key combination to replace it. Press Esc to cancel.'
          : 'Click Record and press a modifier combo (like Fn + Option), an F-key, or Modifier + Key.';
      }
    }
    function stopRecording() {
      if (!recording) return;
      recording = false;
      clearInterval(pollTimer);
      pollTimer = null;
      window.removeEventListener('keydown', onRecordKey, true);
      window.removeEventListener('keyup', onRecordKeyUp, true);
      api.pauseMac(false).catch(() => {});
      recordBtn.hidden = false;
      cancelBtn.hidden = true;
      macShortcut.input.disabled = false;
      resetBadge();
      syncCustomRow();
    }
    async function saveCustom(next) {
      const normalized = normalizeCustomShortcut(next);
      if (!normalized) return;
      stopRecording();
      const prior = settings.macCustomShortcut;
      settings.macCustomShortcut = normalized;
      if (!(await api.save())) {
        settings.macCustomShortcut = prior;
        return;
      }
      api.refreshMac();
      describeMacKey();
      syncCustomRow();
      syncHandsFree();
      toast('Shortcut set to ' + normalized.label);
    }
    function emptyMods() {
      return { fn: false, ctrl: false, option: false, shift: false, cmd: false };
    }
    function mergeMods(target, source) {
      let count = 0;
      for (const k of ['fn', 'ctrl', 'option', 'shift', 'cmd']) {
        if (source?.[k]) target[k] = true;
        if (target[k]) count++;
      }
      return count;
    }
    function updatePreview(mods, extra = '…') {
      const text = formatCustomShortcut(mods);
      badge.textContent = text ? (extra ? text + ' + ' + extra : text) : 'Press keys…';
    }
    function commitModifierOnly() {
      if (!sawMod) return;
      if (!sawMultipleMods && peakModCode && MAC_KEY_CODES[peakModCode]) {
        const info = MAC_KEY_CODES[peakModCode];
        saveCustom({ label: info.label, modifiers: { ...peakMods }, keyCode: info.code });
        return;
      }
      const label = formatCustomShortcut(peakMods);
      if (label) saveCustom({ label, modifiers: { ...peakMods }, keyCode: null });
    }
    async function pollMods() {
      if (!recording) return;
      if (!recorderWrap.isConnected) return stopRecording();
      try {
        const live = await api.readMacModifiers();
        if (!recording) return;
        const activeCount = Object.values(live).filter(Boolean).length;
        if (activeCount > 0) {
          sawMod = true;
          if (activeCount > 1) sawMultipleMods = true;
          const total = mergeMods(peakMods, live);
          if (total > 1) sawMultipleMods = true;
          modCountAt = activeCount;
          updatePreview(peakMods);
        } else if (sawMod && modCountAt > 0) {
          modCountAt = 0;
          commitModifierOnly();
        }
      } catch {
        // Ignore transient IPC read errors while recording.
      }
    }
    function onRecordKeyUp(event) {
      if (!recording) return;
      event.preventDefault();
      event.stopPropagation();
    }
    async function onRecordKey(event) {
      if (!recording) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const mods = {
        fn: !!peakMods?.fn,
        ctrl: event.ctrlKey,
        option: event.altKey,
        shift: event.shiftKey,
        cmd: event.metaKey,
      };
      if (
        event.code === 'Escape' &&
        !mods.fn &&
        !mods.ctrl &&
        !mods.option &&
        !mods.shift &&
        !mods.cmd
      ) {
        stopRecording();
        return;
      }
      const info = MAC_KEY_CODES[event.code];
      if (!info) return;
      if (info.mod) {
        sawMod = true;
        peakMods[info.mod] = true;
        const count = Object.values(peakMods).filter(Boolean).length;
        if (count === 1 && !sawMultipleMods && !peakModCode) peakModCode = event.code;
        else if (count > 1) {
          sawMultipleMods = true;
          peakModCode = null;
        }
        modCountAt = Math.max(modCountAt, count);
        updatePreview(peakMods);
        return;
      }
      // Pull live native flags so Fn + Key works even when Chromium omits Fn.
      try {
        const live = await api.readMacModifiers();
        if (!recording) return;
        mergeMods(mods, live);
      } catch {
        // Proceed with DOM modifier state.
      }
      const hasMod = Object.values(mods).some(Boolean);
      if (!hasMod && !info.fKey) {
        customRow.hint.textContent =
          'Add a modifier (Fn, Ctrl, Option, Shift, or Command) with that key, or press an F-key.';
        return;
      }
      const label = formatCustomShortcut(mods, info.label);
      saveCustom({ label, modifiers: mods, keyCode: info.code });
    }
    async function startRecording() {
      if (recording) return;
      recording = true;
      peakMods = emptyMods();
      peakModCode = null;
      sawMod = false;
      sawMultipleMods = false;
      modCountAt = 0;
      recordBtn.hidden = true;
      cancelBtn.hidden = false;
      macShortcut.input.disabled = true;
      badge.classList.add('listening');
      badge.textContent = 'Press keys…';
      customRow.hint.textContent =
        'Hold a modifier combo and release, or press Modifier + Key. Esc cancels.';
      await api.pauseMac(true).catch(() => {});
      if (!recording) return;
      window.addEventListener('keydown', onRecordKey, true);
      window.addEventListener('keyup', onRecordKeyUp, true);
      pollTimer = setInterval(pollMods, 35);
    }
    recordBtn.onclick = startRecording;
    cancelBtn.onclick = stopRecording;
    cleanupShortcuts = stopRecording;

    const handsFree = preference(
      shortcuts,
      'macHandsFree',
      'Hands-free mode',
      '',
      null,
      async (value, prior) => {
        settings.macHandsFree = value;
        if (!(await api.save())) settings.macHandsFree = prior;
        api.refreshMac();
        describeMacKey();
        syncHandsFree();
      },
    );
    function syncHandsFree() {
      const volume = Object.hasOwn(volumeKeys, settings.macKey);
      const off = settings.macKey === 'Off';
      const unsetCustom = settings.macKey === 'Custom' && !settings.macCustomShortcut;
      handsFree.input.disabled = volume || off || unsetCustom;
      handsFree.input.checked = settings.macHandsFree !== false && !volume;
      const label = macActiveLabel();
      handsFree.hint.textContent = volume
        ? 'Hands-free double-tap is unavailable for volume keys.'
        : off
          ? 'Choose a shortcut key to enable double-tap hands-free recording.'
          : unsetCustom
            ? 'Record a custom shortcut first.'
            : settings.macHandsFree !== false
              ? 'Double-tap ' + label + ' to lock hands-free recording, then tap again to stop.'
              : 'Off. Hold ' + label + ' to dictate and release to finish.';
    }
    function describeMacKey() {
      const hf = settings.macHandsFree !== false;
      macShortcut.hint.textContent =
        settings.macKey === 'Off'
          ? 'The global shortcut is off. You can still use the microphone button.'
          : Object.hasOwn(volumeKeys, settings.macKey)
            ? 'Hold for half a second in a text field and release to finish. macOS can still change volume.'
            : settings.macKey === 'Custom'
              ? settings.macCustomShortcut
                ? hf
                  ? 'Hold ' +
                    settings.macCustomShortcut.label +
                    ' to record, or double-tap for hands-free.'
                  : 'Hold ' + settings.macCustomShortcut.label + ' to record and release to finish.'
                : 'Choose Custom shortcut below to record any key combination.'
              : settings.macKey === 'FnOption'
                ? hf
                  ? 'Hold Fn + Option to record and release. Double-tap for hands-free. Set the Globe key to Do Nothing in System Settings → Keyboard.'
                  : 'Hold Fn + Option to record and release. Set the Globe key to Do Nothing in System Settings → Keyboard.'
                : settings.macKey === 'RightOption'
                  ? hf
                    ? 'Hold Right Option for half a second to record and release. Double-tap for hands-free.'
                    : 'Hold Right Option for half a second to record and release.'
                  : hf
                    ? 'Hold Fn to record and release. Double-tap Fn for hands-free. Set the Globe key to Do Nothing in System Settings → Keyboard.'
                    : 'Hold Fn to record and release. Set the Globe key to Do Nothing in System Settings → Keyboard.';
    }
    describeMacKey();
    syncCustomRow();
    syncHandsFree();
    preference(shortcuts, 'macFn', 'Dictate in other apps', api.macInsertHint(), null, api.configureMac);
    const pasteMode = preference(
      shortcuts,
      'macPasteMode',
      'Paste method',
      'Smart tries direct insertion in native apps and can paste with Command + V. Direct only keeps the clipboard untouched, including when repeating a transcript.',
      {
        smart: 'Smart (Direct + Paste)',
        paste: 'Always paste (Cmd + V)',
        direct: 'Direct only (no clipboard)',
      },
      async (value, prior) => {
        settings.macPasteMode = value;
        if (!(await api.save())) settings.macPasteMode = prior;
        syncPasteControls();
      },
    );
    const restoreClip = preference(
      shortcuts,
      'macRestoreClipboard',
      'Restore clipboard after paste',
      'Put your previous clipboard content back after inserting dictated text.',
      null,
      async (value, prior) => {
        settings.macRestoreClipboard = value;
        if (!(await api.save())) settings.macRestoreClipboard = prior;
        syncPasteControls();
      },
    );
    const pasteDelay = preference(
      shortcuts,
      'macPasteDelay',
      'Clipboard restore delay',
      'Increase if slower apps occasionally paste your previous clipboard item.',
      {
        250: '250 ms',
        350: '350 ms (default)',
        500: '500 ms',
        1000: '1000 ms',
      },
      async (value, prior) => {
        settings.macPasteDelay = Number(value);
        if (!(await api.save())) settings.macPasteDelay = prior;
      },
    );
    function syncPasteControls() {
      const directOnly = settings.macPasteMode === 'direct';
      restoreClip.input.disabled = directOnly;
      pasteDelay.input.disabled = directOnly || settings.macRestoreClipboard === false;
      pasteDelay.input.value = String(settings.macPasteDelay || 350);
      pasteMode.input.value = settings.macPasteMode || 'smart';
    }
    syncPasteControls();

    const triggerSubmit = preference(
      shortcuts,
      'macTriggerSubmit',
      'Auto-press Enter keyword',
      'Say a trigger keyword at the end of dictation (e.g., “hello world enter”) to remove the keyword and press Return after pasting.',
      null,
      async (value, prior) => {
        settings.macTriggerSubmit = value;
        if (!(await api.save())) settings.macTriggerSubmit = prior;
        syncTriggerKeywords();
      },
    );
    const triggerInput = element('input');
    triggerInput.type = 'text';
    triggerInput.id = 'setting-macTriggerKeywords';
    triggerInput.maxLength = 300;
    triggerInput.placeholder = 'enter, press enter, send';
    triggerInput.value = settings.macTriggerKeywords ?? 'enter, press enter, send';
    const triggerRow = row(
      shortcuts,
      'Trigger keywords',
      'Comma-separated phrases matched only at the end of your speech.',
      triggerInput,
    );
    triggerInput.setAttribute('aria-label', 'Trigger keywords');
    triggerInput.onchange = async () => {
      const prev = settings.macTriggerKeywords;
      settings.macTriggerKeywords = triggerInput.value.trim();
      let saved = false;
      try {
        saved = await api.save();
      } catch (err) {
        toast(err.message);
      } finally {
        if (!saved) {
          settings.macTriggerKeywords = prev;
          triggerInput.value = prev;
        }
      }
    };
    function syncTriggerKeywords() {
      triggerSubmit.input.checked = settings.macTriggerSubmit !== false;
      triggerInput.disabled = !triggerSubmit.input.checked;
      triggerRow.hint.textContent = triggerInput.disabled
        ? 'Enable Auto-press Enter keyword above to use voice submit triggers.'
        : 'Comma-separated end-of-speech commands (e.g. enter, press enter, send). Skips natural verb/negated phrases like “want to send” or “do not enter” unless paused with punctuation.';
    }
    syncTriggerKeywords();
  }
  preference(
    shortcuts,
    'soundCues',
    'Sound feedback',
    'Play subtle tones when dictation starts, stops, and finishes inserting.',
  );
  let selection;
  if (!mac) {
    async function rebind(field, value) {
      const previous = settings[field];
      settings[field] = value;
      if (!(await api.save())) {
        settings[field] = previous;
        return;
      }
      await api.bind();
      updateKeys();
    }
    const keys = Object.fromEntries(['F6', 'F7', 'F8', 'F9', 'F10', 'F11'].map((key) => [key, key]));
    if (windows) Object.assign(keys, volumeKeys);
    if (windows) keys.Off = 'Off';
    const key = preference(shortcuts, 'key', 'Talk key', '', keys, (value) => rebind('key', value));
    if (windows) {
      const insert = preference(
        shortcuts,
        'paste',
        'Insert into active app',
        'Type a single line directly at the original cursor. Leave off to review in Voxa first.',
        null,
        async (value, prior) => {
          settings.paste = value;
          if (!(await api.save())) settings.paste = prior;
          fallback.input.disabled = !settings.paste;
        },
      );
      const fallback = preference(
        shortcuts,
        'clipboardFallback',
        'Allow clipboard fallback',
        'Use paste for multiline text, long passages and selection edits. Clipboard managers may retain a copy.',
      );
      fallback.input.disabled = !insert.input.checked;
      selection = preference(
        shortcuts,
        'selection',
        'Voice commands for selected text',
        '',
        null,
        (value) => rebind('selection', value),
      );
    }
    function updateKeys() {
      const volume = Object.hasOwn(volumeKeys, settings.key);
      key.hint.textContent =
        settings.key === 'Off'
          ? 'The global talk key is off. You can still use the microphone button.'
          : !system.connected
            ? 'Global shortcut unavailable. Choose another key or use the microphone button.'
            : windows
              ? volume
                ? 'Hold in a text field for half a second to speak. Release to finish. A quick tap adjusts volume.'
                : 'Hold to dictate. Double-tap for hands-free recording and tap again to stop.'
              : 'Press once to record and again to stop. Use Copy to transfer your text.';
      if (selection) {
        selection.input.disabled = volume || settings.key === 'Off';
        selection.hint.textContent = selection.input.disabled
          ? 'Choose a function key to enable selection commands.'
          : settings.selection && !system.commandKey
            ? 'Command shortcut unavailable. Choose another talk key.'
            : 'Select text and press Ctrl + Shift + ' +
              settings.key +
              ' to read the selection and record an instruction. Press ' +
              settings.key +
              ' to stop.';
      }
    }
    updateKeys();
  }

  const writing = section('writing', 'Writing preferences', 'wand-sparkles');
  for (const [prop, label, description] of [
    ['fillers', 'Remove fillers', 'Clean up hesitations such as “um” and “uh”.'],
    ['corrections', 'Spoken corrections', 'Use the revised value when you correct yourself.'],
    ['lists', 'Smart lists', 'Format spoken sequences as lists.'],
    ['voiceCommands', 'Spoken formatting', 'Recognize phrases like “new line” and “new paragraph”.'],
    [
      'autoParagraphs',
      'Smart paragraphs',
      'Automatically break long speech, pauses (2+ sec), and topic shifts into clean paragraphs.',
    ],
    ['punctuation', 'Automatic punctuation', 'Adjust capitalization and sentence endings.'],
  ])
    preference(writing, prop, label, description);
  writing.append(
    element('p', 'Formatting varies by language. Verbatim preserves the original transcript.'),
  );

  if (windows || mac) {
    const profiles = section('profiles', 'App styles', 'sliders-horizontal');
    const { left } = row(
      profiles,
      'Automatic style overrides',
      mac
        ? 'Use an app name such as Mail or Notes. Choose Automatic in Dictation to apply these styles when using your hold key.'
        : 'Use an executable name such as Code.exe or Outlook.exe. Choose Automatic in Dictation to apply these styles.',
    );
    const fields = element('form', '', 'flex');
    const name = element('input');
    name.required = true;
    name.maxLength = 80;
    name.placeholder = 'App name';
    name.setAttribute('aria-label', 'App name');
    const style = element('select');
    style.setAttribute('aria-label', 'App style');
    choices(
      style,
      Object.fromEntries(Object.entries(api.styles).filter(([k]) => k !== 'auto')),
      'natural',
    );
    const add = element('button', 'Set style', 'btn');
    fields.append(name, style, add);
    left.append(fields);
    const overrides = element('div');
    profiles.append(overrides);

    async function change(exe, value) {
      const previous = settings.profiles;
      settings.profiles = { ...previous, [exe]: value };
      if (!value) delete settings.profiles[exe];
      if (!(await api.save())) {
        settings.profiles = previous;
        return;
      }
      overrides.replaceChildren();
      showProfiles();
      name.value = '';
    }
    function showProfiles() {
      for (const [exe, value] of Object.entries(settings.profiles)) {
        row(
          overrides,
          exe,
          api.styles[value],
          button('Remove', () => change(exe, null)),
        );
      }
    }
    fields.onsubmit = async (e) => {
      e.preventDefault();
      const exe = name.value
        .trim()
        .toLowerCase()
        .replace(/\.exe$/, '');
      if (!/^[\p{L}\p{N}][\p{L}\p{N} ._+-]*$/u.test(exe))
        return toast('Enter an app name without a path.');
      try {
        await change(exe, style.value);
      } catch (error) {
        toast(error.message);
      }
    };
    showProfiles();
  }

  const ai = section('writer', 'Optional local AI', 'sparkles');
  const models = { '': 'Off' };
  if (settings.writer) models[settings.writer] = settings.writer;
  const writer = preference(
    ai,
    'writer',
    'Ollama model',
    'Install Ollama on this computer, download a local text model and start Ollama. Use OLLAMA_NO_CLOUD=1 to disable cloud features.',
    models,
    async (value) => {
      const prev = settings.writer,
        auto = settings.autoRewrite;
      settings.writer = value;
      if (!value) settings.autoRewrite = false;
      if (!(await api.save())) {
        settings.writer = prev;
        settings.autoRewrite = auto;
      }
      updateAuto();
    },
  );
  writer.left.append(
    button(
      'Find local models',
      async () => {
        const list = await api.ollama();
        const names = Object.fromEntries(list.map((name) => [name, name]));
        if (settings.writer && !list.includes(settings.writer))
          names[settings.writer] = 'Saved model unavailable';
        choices(writer.input, { '': 'Off', ...names }, settings.writer);
        if (!list.length) toast('No local models found. Download a text model in Ollama first.');
      },
      'flat',
    ),
  );

  const auto = preference(
    ai,
    'autoRewrite',
    'Rewrite each dictation',
    'Uses the selected local model and your instructions. Verbatim skips rewriting.',
    null,
    async (value) => {
      if (value && !settings.custom.trim()) {
        toast('Add writing instructions first.');
        custom.focus();
        return;
      }
      const previous = settings.autoRewrite;
      settings.autoRewrite = value;
      if (!(await api.save())) settings.autoRewrite = previous;
    },
  );
  const custom = element('textarea');
  custom.maxLength = 4000;
  custom.rows = 3;
  custom.placeholder = 'Polish the writing while preserving facts, numbers and tone.';
  custom.setAttribute('aria-label', 'Writing instructions');
  custom.value = settings.custom;
  const prompt = row(
    ai,
    'Writing instructions',
    'Add instructions and choose a model to enable automatic rewriting.',
  );
  prompt.left.append(custom);
  function updateAuto() {
    auto.input.disabled = !settings.writer;
    auto.input.checked = !auto.input.disabled && settings.autoRewrite;
  }
  custom.onchange = async () => {
    const prev = settings.custom,
      oldAuto = settings.autoRewrite;
    settings.custom = custom.value.trim();
    if (!settings.custom) settings.autoRewrite = false;
    let saved = false;
    try {
      saved = await api.save();
    } catch (error) {
      toast(error.message);
    } finally {
      if (!saved) {
        custom.value = settings.custom = prev;
        settings.autoRewrite = oldAuto;
      }
      updateAuto();
    }
  };
  updateAuto();

  const privacy = section('privacy', 'Privacy and storage', 'shield-check');
  row(
    privacy,
    'Local storage',
    system.warning ||
      (system.secure
        ? 'Voxa encrypts saved data using your system keyring. Audio recordings are never saved by Voxa.'
        : 'No secure keyring is available. Changes, notes and history stay in memory until you quit.'),
  );
  preference(
    privacy,
    'history',
    'Dictation history',
    'Keep dictated text and finished selection edits locally. Original selections stay out of history. Rewritten dictations include the earlier draft for undo.',
    {
      off: 'Off',
      day: '24 hours',
      keep: 'Until deleted',
    },
    async (value) => {
      const previous = data.history,
        retention = settings.history;
      const cutoff = Date.now() - 86400000;
      const next =
        value === 'off'
          ? []
          : value === 'day'
            ? previous.filter((item) => item.time > cutoff)
            : previous;
      const removed = previous.length - next.length;
      if (
        removed &&
        !(await api.confirm(
          'This deletes ' +
            removed +
            (removed === 1 ? ' saved dictation.' : ' saved dictations.') +
            ' Continue?',
        ))
      )
        return;
      settings.history = value;
      data.history = next;
      if (!(await api.save())) {
        data.history = previous;
        settings.history = retention;
      }
    },
  );
  preference(
    privacy,
    'stats',
    'Usage statistics',
    'Count words, dictations and duration locally. Clear existing counts in Usage.',
  );
  row(
    privacy,
    'Erase local data',
    mac || windows
      ? 'Remove notes, history, preferences and vocabulary, and turn off Start at login. Downloaded models stay on this computer.'
      : 'Remove notes, history, preferences and vocabulary. Downloaded models stay on this computer.',
    button('Reset Voxa', api.reset, 'danger'),
  );
  return { refreshLogin, cleanup: cleanupShortcuts };
}
