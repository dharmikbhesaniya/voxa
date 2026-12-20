import { formatText, resolveStyle, transformText, commands } from './intelligence.mjs';

export const defaults = {
  model: 'base',
  language: 'auto',
  style: 'auto',
  key: 'F8',
  deviceId: '',
  translate: false,
  selection: false,
  paste: false,
  clipboardFallback: false,
  macFn: false,
  macKey: 'Fn',
  macHandsFree: true,
  macCustomShortcut: null,
  macPasteMode: 'smart',
  macRestoreClipboard: true,
  macPasteDelay: 350,
  soundCues: true,
  append: true,
  voiceCommands: true,
  punctuation: true,
  corrections: true,
  lists: true,
  fillers: true,
  history: 'off',
  stats: false,
  writer: '',
  custom: '',
  profiles: {},
  autoRewrite: false,
};
export const models = {
  tiny: 'Tiny · 44 MB',
  base: 'Base · 80 MB',
  small: 'Small · 252 MB',
  turbo: 'Turbo · 1.09 GB',
};
export const styles = {
  auto: 'Automatic',
  natural: 'Natural',
  casual: 'Casual',
  formal: 'Formal',
  email: 'Email',
  notes: 'Notes',
  code: 'Code',
  prompt: 'AI prompt',
  verbatim: 'Verbatim',
};

export function initialData(saved = {}) {
  const data = { settings: { ...defaults, profiles: {}, ...saved.settings } };
  for (const key of ['dictionary', 'snippets', 'notes', 'history', 'stats']) {
    data[key] = Array.isArray(saved[key]) ? saved[key] : [];
  }
  return data;
}

export function prune(data, now = Date.now()) {
  const size = data.history.length;
  if (data.settings.history === 'off') data.history = [];
  if (data.settings.history === 'day')
    data.history = data.history.filter((row) => row.time > now - 86400000);
  return size !== data.history.length;
}
export function count(text) {
  return [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].reduce(
    (n, w) => n + Number(w.isWordLike),
    0,
  );
}
export function speechOptions(data, context, command = false, app = '') {
  const { model, language, translate } = data.settings;
  const style =
    data.settings.style === 'auto' ? resolveStyle(app, data.settings.profiles) : data.settings.style;
  return {
    model,
    language,
    translate: !command && model !== 'turbo' && translate,
    prompt:
      command || style === 'verbatim'
        ? ''
        : [context, ...data.dictionary.map((t) => t.to)].filter(Boolean).join(', ').slice(0, 1024),
  };
}
export function transcript(raw, data, app, context) {
  const { settings, dictionary, snippets } = data;
  const style = settings.style === 'auto' ? resolveStyle(app, settings.profiles) : settings.style;
  const config = { ...settings, style, context, dictionary, snippets };
  if (config.translate) config.language = 'en';
  return { style, text: formatText(raw, config) };
}
// Short local commands are deterministic. Free-form instructions require
// a user-selected, local model and a separate, explicit command gesture.
export function directCommand(instruction) {
  const phrase = instruction
    .toLowerCase()
    .trim()
    .replace(/[.!?,]+$/, '')
    .replace(/^please\s+/, '')
    .replace(/\s+please$/, '');
  const aliases = {
    'make it formal': 'Make formal',
    'make this formal': 'Make formal',
    'make it casual': 'Make casual',
    'make this casual': 'Make casual',
    'make it a list': 'Bullet list',
    'make a list': 'Bullet list',
    'bullet points': 'Bullet list',
    'number this list': 'Numbered list',
    'all caps': 'Uppercase',
    'upper case': 'Uppercase',
    'lower case': 'Lowercase',
    'fix the punctuation': 'Fix punctuation',
    'clean this up': 'Clean up',
  };
  return (
    commands.find((c) => c.toLowerCase() === phrase) ||
    (Object.hasOwn(aliases, phrase) ? aliases[phrase] : null)
  );
}
export async function editSelection(text, instruction, settings, context, rewrite) {
  const command = directCommand(instruction);
  if (command) return transformText(text, command);
  if (!settings.writer)
    throw new Error(
      'Unrecognized command. Try “Make formal” or choose a local writing model in Settings.',
    );
  return rewrite({ text, instruction, model: settings.writer, context });
}

export function correction(before, after) {
  if (!before || !after || before === after || before.length > 15000 || after.length > 15000) return;
  const previous = before.match(/[\p{L}\p{N}\p{M}_'-]+/gu) ?? [];
  const current = after.match(/[\p{L}\p{N}\p{M}_'-]+/gu) ?? [];
  if (previous.length !== current.length) return;
  const changes = previous.map((from, i) => ({ from, to: current[i] })).filter((t) => t.from !== t.to);
  const term = changes[0];
  if (
    changes.length === 1 &&
    term.from.length > 1 &&
    term.from.length <= 60 &&
    term.to.length <= 60 &&
    !/[0-9]/.test(term.from + term.to)
  )
    return term;
}
