import { macKeys, volumeKeys } from './shortcut.mjs';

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
  let refreshLogin;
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
    const hold = preference(shortcuts, 'macKey', 'Hold key', '', macKeys, async (value, prior) => {
      settings.macKey = value;
      if (!(await api.save())) settings.macKey = prior;
      api.refreshMac();
      describeHold();
    });
    function describeHold() {
      hold.hint.textContent = Object.hasOwn(volumeKeys, settings.macKey)
        ? 'Hold for half a second in a text field. macOS can still change volume. If the key is unavailable, choose Fn or Right Option.'
        : settings.macKey === 'RightOption'
          ? 'Hold Right Option alone for half a second. Release after speaking.'
          : 'Set the Globe key to Do Nothing in System Settings → Keyboard. Hold Fn alone to speak.';
    }
    describeHold();
    preference(
      shortcuts,
      'macFn',
      'Dictate in other apps',
      api.macHints[system.macStatus],
      null,
      api.configureMac,
    );
  }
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
  if (mac || windows) keys.Off = 'Off';
  const key = preference(shortcuts, 'key', mac ? 'Hands-free key' : 'Talk key', '', keys, (value) =>
    rebind('key', value),
  );
  let selection;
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
            : mac
              ? 'Press once to start and again to stop in Voxa. Use your hold key for direct insertion.'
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

  const writing = section('writing', 'Writing preferences', 'wand-sparkles');
  for (const [prop, label, description] of [
    ['fillers', 'Remove fillers', 'Clean up hesitations such as “um” and “uh”.'],
    ['corrections', 'Spoken corrections', 'Use the revised value when you correct yourself.'],
    ['lists', 'Smart lists', 'Format spoken sequences as lists.'],
    ['voiceCommands', 'Spoken formatting', 'Recognize phrases like “new line” and “new paragraph”.'],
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
    'Keep finished text locally for the period you choose.',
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
  return refreshLogin;
}
