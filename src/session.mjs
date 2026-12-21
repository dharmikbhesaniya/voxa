import { formatText, resolveStyle, resolveCategory, transformText, commands } from './intelligence.mjs';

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
  macTriggerSubmit: true,
  macTriggerKeywords: 'enter, press enter, send',
  autoParagraphs: true,
  whisperMode: false,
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
  very_casual: 'Very casual',
  formal: 'Formal',
  excited: 'Excited!',
  email: 'Email',
  notes: 'Notes',
  code: 'Code',
  prompt: 'AI prompt',
  verbatim: 'Verbatim',
};

export function initialData(saved = {}) {
  const data = { settings: { ...defaults, profiles: {}, ...saved.settings } };
  for (const key of ['dictionary', 'snippets', 'notes', 'history', 'stats', 'meetings']) {
    data[key] = Array.isArray(saved[key]) ? saved[key] : [];
  }
  return data;
}

// Keep Undo AI edit for dictated text. A selection belongs to the source
// application and must never become the history entry's raw transcript.
export function historyEntry({ time, text, seconds, style, aiEdited, rawText }) {
  const entry = { time, text, seconds, style };
  if (aiEdited) {
    entry.aiEdited = true;
    if (style !== 'command') entry.rawText = rawText;
  }
  return entry;
}

export function prune(data, now = Date.now()) {
  const size = data.history.length;
  if (data.settings.history === 'off') data.history = [];
  if (data.settings.history === 'day')
    data.history = data.history.filter((row) => row.time > now - 86400000);
  let changed = size !== data.history.length;
  // Repair older command entries on load, including when retention is set
  // to 'keep'. Preserve the finished edit and the user's other entries.
  for (const row of data.history) {
    if (row?.style === 'command' && Object.hasOwn(row, 'rawText')) {
      delete row.rawText;
      changed = true;
    }
  }
  return changed;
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
    whisperMode: data.settings.whisperMode === true,
    prompt:
      command || style === 'verbatim'
        ? ''
        : [context, ...data.dictionary.map((t) => t.to)].filter(Boolean).join(', ').slice(0, 1024),
  };
}
export function transcript(raw, data, app, context, extra = {}) {
  const { settings, dictionary, snippets } = data;
  const style = settings.style === 'auto' ? resolveStyle(app, settings.profiles) : settings.style;
  const category = resolveCategory(app);
  const config = {
    ...settings,
    style,
    context,
    dictionary,
    snippets,
    autoParagraphs: settings.autoParagraphs !== false,
    ...(extra.segments ? { segments: extra.segments } : {}),
    ...(extra.targetRole ? { targetRole: extra.targetRole } : {}),
  };
  if (config.translate) config.language = 'en';
  return { style, category, text: formatText(raw, config) };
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

export function parseTriggerKeywords(value) {
  if (typeof value !== 'string') return [];
  const seen = new Set();
  const list = [];
  for (const part of value.split(',')) {
    const clean = part.trim().toLowerCase().replace(/\s+/g, ' ');
    if (clean && clean.length <= 60 && !seen.has(clean)) {
      seen.add(clean);
      list.push(clean);
    }
  }
  // Match longer phrases first (e.g. "press enter" before "enter").
  return list.sort((a, b) => b.length - a.length);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Only used when there is NO pause/punctuation separator (.,?!;:) right before the keyword.
const NEGATED_PREFIX =
  /(?<!\bor\s)\b(?:not|never|don['’]?t|won['’]?t|can['’]?t|shouldn['’]?t|didn['’]?t|doesn['’]?t|wouldn['’]?t|mustn['’]?t|couldn['’]?t|do not|will not|cannot|did not|does not|would not|should not|could not|must not|no)\s+$/i;
const GRAMMAR_PREFIX =
  /\b(?:to|will|shall|can|could|should|would|may|might|must|let(?:\s+me|\s+us|'s)|(?:can|could|will|would|should|shall|may|might|must|do|did|does)\s+(?:you|we|i|they|he|she|it))\s+$/i;
const EXPLICIT_COMMAND_PREFIX = /^(?:press|hit|tap|click)\s+/i;
const CLAUSE_BREAK_BEFORE = /[.?!,;:\u2014\u2013-]\s*$/;

// Detects a configured trigger keyword at the end of a dictated utterance,
// strips it cleanly, and signals that Return/Enter should be pressed after paste.
// Distinguishes standalone voice commands (e.g. "working or not enter", "done. Enter.")
// from words belonging to the sentence itself (e.g. "do not enter", "want to send", "can you send").
export function extractTriggerEnter(raw, formatted, settings) {
  if (!settings?.macTriggerSubmit) return { text: formatted, pressEnter: false };
  const keywords = parseTriggerKeywords(settings.macTriggerKeywords);
  if (!keywords.length) return { text: formatted, pressEnter: false };

  const matchEnd = (input, rawHint = '') => {
    const trimmed = String(input || '').replace(/[\s.!?,;:]+$/u, '');
    const rawTrimmed = String(rawHint || '').replace(/[\s.!?,;:]+$/u, '');
    for (const kw of keywords) {
      const re = new RegExp('(?:^|[\\s,.;:!?])(' + escapeRe(kw) + ')$', 'i');
      const m = trimmed.match(re);
      if (!m) continue;
      const start = trimmed.length - m[1].length;
      const before = trimmed.slice(0, start);
      const rawMatch = rawTrimmed.match(re);
      const rawBefore = rawMatch ? rawTrimmed.slice(0, rawTrimmed.length - rawMatch[1].length) : '';
      const hasPauseBreak = CLAUSE_BREAK_BEFORE.test(before) || CLAUSE_BREAK_BEFORE.test(rawBefore);
      const explicitPhrase = EXPLICIT_COMMAND_PREFIX.test(kw);

      // Negation always blocks unless there was an explicit sentence break (.?!) before the command.
      const sentenceBreak = /[.?!]\s*$/.test(before) || /[.?!]\s*$/.test(rawBefore);
      if (!sentenceBreak && NEGATED_PREFIX.test(before)) return null;
      // Modal/infinitive verb collocations ("want to send", "will enter", "can you send")
      // belong to the sentence unless separated by a pause or using an explicit command phrase.
      if (!explicitPhrase && !hasPauseBreak && GRAMMAR_PREFIX.test(before)) return null;

      // Preserve sentence-ending punctuation (.?!) before the trigger; drop commas/spaces.
      const cleaned = sentenceBreak ? before.trimEnd() : before.replace(/[\s,;:\-]+$/u, '').trimEnd();
      return { before: cleaned };
    }
    return null;
  };

  // First check the formatted output directly (with raw speech as pause/punctuation context).
  const direct = matchEnd(formatted, raw);
  if (direct) return { text: direct.before, pressEnter: true };

  // Also check raw speech in case intelligence.mjs converted "press enter" / "hit enter" into "\n".
  const fromRaw = matchEnd(raw, raw);
  if (fromRaw && /\n$/.test(formatted)) {
    return { text: formatted.replace(/\n{1,2}$/, '').trimEnd(), pressEnter: true };
  }
  return { text: formatted, pressEnter: false };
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
