// Offline transcript editing. Nothing in this module reads a selection, performs
// an action, or looks up data outside the arguments to these pure functions.
const styles = new Set([
  'natural',
  'verbatim',
  'casual',
  'very_casual',
  'formal',
  'excited',
  'email',
  'notes',
  'code',
  'prompt',
]);
const profiles = {
  email: [
    'outlook',
    'olk',
    'mail',
    'thunderbird',
    'superhuman',
    'gmail',
    'mail.google.com',
    'outlook.live.com',
    'outlook.office.com',
    'mail.proton.me',
    'app.fastmail.com',
    'com.apple.mail',
    'com.microsoft.outlook',
    'org.mozilla.thunderbird',
    'com.superhuman.electron',
  ],
  casual: [
    'slack',
    'teams',
    'ms-teams',
    'microsoft teams',
    'chat.google.com',
    'app.slack.com',
    'teams.microsoft.com',
    'linear',
    'linear.app',
    'com.tinyspeck.slackmacgap',
    'com.microsoft.teams2',
    'com.microsoft.teams',
  ],
  very_casual: [
    'discord',
    'discord.com',
    'whatsapp',
    'web.whatsapp.com',
    'telegram',
    'web.telegram.org',
    'messages',
    'messages.google.com',
    'signal',
    'com.apple.mobilesms',
    'net.whatsapp.whatsapp',
    'ru.keepcoder.telegram',
    'org.whispersystems.signal-desktop',
    'com.hnc.discord',
  ],
  code: [
    'code',
    'code - insiders',
    'visual studio code',
    'cursor',
    'windsurf',
    'antigravity',
    'antigravity ide',
    'devenv',
    'xcode',
    'idea64',
    'github.com',
    'gitlab.com',
    'com.microsoft.vscode',
    'com.todesktop.230313mzl4w4u92',
    'com.exafunction.windsurf',
    'com.apple.dt.xcode',
  ],
  prompt: [
    'chatgpt',
    'chatgpt.com',
    'claude',
    'claude.ai',
    'gemini.google.com',
    'perplexity.ai',
    'aistudio.google.com',
    'codex',
    'copilot',
    'com.openai.chat',
    'com.anthropic.claudefordesktop',
  ],
  notes: [
    'notion',
    'notion.so',
    'notion.id',
    'obsidian',
    'md.obsidian',
    'onenote',
    'notes',
    'com.apple.notes',
    'docs.google.com',
    'confluence.atlassian.net',
    'com.microsoft.word',
    'com.apple.iwork.pages',
  ],
  verbatim: ['terminal', 'windowsterminal', 'powershell', 'pwsh', 'cmd', 'iterm2', 'warp', 'ghostty'],
};

const appId = (name) =>
  String(name)
    .trim()
    .toLowerCase()
    .split(/[\\/]/)
    .pop()
    .replace(/^www\./, '')
    .replace(/\.(exe|app)$/, '');

const categoryNames = {
  email: 'Email',
  casual: 'Work messaging',
  very_casual: 'Personal messaging',
  code: 'Code',
  prompt: 'AI',
  notes: 'Document',
  verbatim: 'Terminal',
};

function candidates(appInfo) {
  if (!appInfo) return [];
  if (typeof appInfo === 'string') return [appId(appInfo)].filter(Boolean);
  return [appInfo.domain, appInfo.bundleId, appInfo.app].map(appId).filter(Boolean);
}

/** Exact, case-insensitive domain, bundleId, or app/executable matches. User rules override defaults. */
export function resolveStyle(appInfo, rules = {}) {
  const ids = candidates(appInfo);
  if (!ids.length) return 'natural';
  for (const id of ids) {
    for (const [name, style] of Object.entries(rules)) {
      if (id === appId(name) && styles.has(style)) return style;
    }
  }
  for (const id of ids) {
    const match = Object.keys(profiles).find((key) => profiles[key].includes(id));
    if (match) return match;
  }
  return 'natural';
}

export function resolveCategory(appInfo) {
  const ids = candidates(appInfo);
  for (const id of ids) {
    const match = Object.keys(profiles).find((key) => profiles[key].includes(id));
    if (match) return categoryNames[match] || 'Other';
  }
  return 'Other';
}

const escape = (s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const word = '[\\p{L}\\p{M}\\p{N}_]';
const capitalize = (text) =>
  text.replace(
    /^([\s"'“‘(\[]*)(\p{Ll})(?![\p{L}\d]*\p{Lu})/u,
    (_, prefix, c) => prefix + c.toUpperCase(),
  );
const compact = (text) =>
  text
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n');

// Never feed expanded snippets, proper names or markup back through the parser.
// A returned string such as "$&", "new line", or another trigger is always data.
function literals(input) {
  const values = new Map();
  const existing = new Set(input.match(/\p{Co}/gu));
  const seen = new Map();
  let id = 0xe000;
  function hide(value) {
    if (seen.has(value)) return seen.get(value);
    let token;
    do {
      if (id === 0xf900) id = 0xf0000;
      if (id === 0xffffe) id = 0x100000;
      if (id > 0x10fffd) throw new RangeError('Too many distinct terms in one transcript');
      token = String.fromCodePoint(id++);
    } while (existing.has(token));
    values.set(token, value);
    seen.set(value, token);
    return token;
  }
  const reveal = (text) => text.replace(/\p{Co}/gu, (t) => values.get(t) ?? t);
  return { hide, reveal };
}

function expandVariables(text) {
  if (!text.includes('{')) return text;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const date = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
  const time = pad(now.getHours()) + ':' + pad(now.getMinutes());
  const weekday = now.toLocaleDateString(undefined, { weekday: 'long' });
  const vars = {
    '{date}': date,
    '{time}': time,
    '{datetime}': date + ' ' + time,
    '{weekday}': weekday,
  };
  return text.replace(/\{(?:date|time|datetime|weekday)\}/gi, (match) => vars[match.toLowerCase()] ?? match);
}

function personalize(text, { dictionary = [], snippets = [], context = '' }, hide) {
  const lookup = new Map();
  const snippetKeys = new Set();
  // Only borrow the spelling of an explicitly supplied identifier. No
  // surrounding text is ever inserted as a completion.
  for (const [token] of context.slice(0, 8192).matchAll(/[\p{L}_][\p{L}\p{M}\p{N}_]*/gu)) {
    if (!/\p{Ll}\p{Lu}|^\p{Lu}{2,}$|\w_\w/u.test(token)) continue;
    lookup.set(token.toLowerCase(), token);
    lookup.set(
      token
        .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
        .replace(/_/g, ' ')
        .toLowerCase(),
      token,
    );
  }
  for (const pair of dictionary) {
    if (typeof pair?.from !== 'string' || typeof pair.to !== 'string') continue;
    const key = pair.from.trim().toLowerCase();
    if (key) lookup.set(key, pair.to);
  }
  for (const pair of snippets) {
    if (typeof pair?.from !== 'string' || typeof pair.to !== 'string') continue;
    const key = pair.from.trim().toLowerCase();
    if (key) {
      lookup.set(key, pair.to);
      snippetKeys.add(key);
    }
  }
  if (!lookup.size) return text;
  // Keep the Unicode boundary checks outside the alternatives so dictionaries
  // of hundreds of names don't produce hundreds of copies of the regex.
  const words = [],
    cjk = [];
  for (const key of [...lookup.keys()].sort((a, b) => b.length - a.length)) {
    const terms = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(key) ? cjk : words;
    terms.push(escape(key));
  }
  const pattern = [];
  if (words.length) pattern.push('(?<!' + word + ')(?:' + words.join('|') + ')(?!' + word + ')');
  if (cjk.length) pattern.push(cjk.join('|'));
  let length = text.length;
  return text.replace(new RegExp(pattern.join('|'), 'giu'), (match) => {
    const key = match.toLowerCase();
    let replacement = lookup.get(key) ?? match;
    if (snippetKeys.has(key)) replacement = expandVariables(replacement);
    length += replacement.length - match.length;
    if (length > 200_000)
      throw new RangeError('Expanded text is too long. Shorten your snippet or dictation.');
    return hide(replacement);
  });
}

const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const small = [
  ...digits,
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const tens = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const numberWord =
  '(?:' + tens.join('|') + ')(?:[ -](?:' + digits.join('|') + '))?|(?:' + small.join('|') + ')';
const number = (s) => {
  const [a, b] = s.toLowerCase().split(/[ -]/);
  if (tens.includes(a)) return (tens.indexOf(a) + 2) * 10 + (b ? digits.indexOf(b) : 0);
  return small.includes(a) ? small.indexOf(a) : s;
};
const count = new RegExp(
  '(?<![\\d.,:$€])\\b(' +
    numberWord +
    '|[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]+)?)(?: point (' +
    digits.join('|') +
    '|[0-9]+))? (percent|per cent|dollars?|euros?|pounds?|a\\.?m|p\\.?m)\\b',
  'gi',
);
const digitGroup = new RegExp('\\bdigits ((?:(?:' + digits.join('|') + '|[0-9])\\b *)+)', 'gi');

function numbers(text) {
  return text
    .replace(
      digitGroup,
      (raw, group) => group.trim().split(/ +/).map(number).join('') + (raw.endsWith(' ') ? ' ' : ''),
    )
    .replace(count, (raw, major, minor, unit, index, source) => {
      if (
        /(?:hundred|thousand|million|billion|point)(?: and)? $/i.test(
          source.slice(Math.max(0, index - 20), index),
        )
      )
        return raw;
      const value = String(number(major)) + (minor ? '.' + number(minor) : '');
      if (/cent$/i.test(unit)) return value + '%';
      if (/^(dollar|euro)/i.test(unit)) return (/^d/i.test(unit) ? '$' : '€') + value;
      if (/^pound/i.test(unit)) return value + ' ' + unit; // weight is also possible
      return value + ' ' + unit.replaceAll('.', '').toUpperCase();
    });
}

// Only revise matching kinds of detail. The word "actually" alone is not
// sufficient evidence for deleting the preceding clause.
const details = [
  '[$€]?(?:[0-9]+(?:,[0-9]{3})*(?:[.:][0-9]+)?|' +
    numberWord +
    ')(?: ?(?:am|pm|%)| (?:percent|per cent|dollars?|euros?|pounds?))?',
  '(?:(?:this|next|last) )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tomorrow|yesterday',
  '(?:january|february|march|april|may|june|july|august|september|october|november|december)(?: [0-9]{1,2}(?:st|nd|rd|th)?)?',
  'red|green|blue|yellow|pink|orange|purple|white|black|brown|gray|grey',
];
const revisionPatterns = details.map(
  (detail) =>
    new RegExp(
      '(?<![\\w.,:$€])(' +
        detail +
        ')[ ,–—]+(?:actually|i mean|no[, ]+wait|scratch that|correction)[ ,–—]+(' +
        detail +
        ')(?![\\w%]|[.,:]\\d)',
      'gi',
    ),
);
const units = /(?: ?(?:am|pm|%)| (?:percent|per cent|dollars?|euros?|pounds?))$/i;
function correct(text) {
  for (const pattern of revisionPatterns) {
    // Up to three successive revisions, without discarding an earlier unit
    // or turning "I may actually march" into "I march".
    for (let i = 0; i < 3; i++) {
      const updated = text.replace(pattern, (match, before, after, index, source) => {
        if (/^(may|march)$/i.test(before) && !match.includes(',')) return match;
        // Avoid editing just the last part of a compound number or range.
        const previous = source.slice(Math.max(0, index - 22), index);
        if (/(?:hundred|thousand|million|billion|point)(?: and)? $|[0-9]-$/i.test(previous))
          return match;
        const unit = before.match(units);
        if (!units.test(after) && !/^[$€]/.test(after)) {
          if (unit) return after + unit[0];
          if (/^[$€]/.test(before)) return before[0] + after;
        }
        const week = before.match(/^(?:next|last|this) /i);
        if (week && /^\w+day$/i.test(after) && !/^(today|yesterday)$/i.test(after))
          return week[0] + after;
        return after;
      });
      if (updated === text) break;
      text = updated;
    }
  }
  // An explicit, separate "scratch that" retracts one sentence on this line.
  return text.replace(/(^|[.!?][ \t]+)[^.!?\n]+[.!?,][ \t]*scratch that(?:[,!.]|$)[ \t]*/gim, '$1');
}

const markers = {
  en: [
    ['new paragraph', '\n\n'],
    ['new line(?! of\\b)|next line|line break', '\n'],
    ['question mark', '?'],
    ['exclamation (?:point|mark)', '!'],
    ['full stop|period(?! of\\b)', '.'],
    ['comma', ','],
    ['semicolon|semi colon', ';'],
    ['colon', ':'],
    ['em dash', '—'],
    ['open (?:paren|parenthesis|parentheses)', '('],
    ['close (?:paren|parenthesis|parentheses)', ')'],
    ['open (?:square )?bracket', '['],
    ['close (?:square )?bracket', ']'],
    ['open (?:curly )?brace', '{'],
    ['close (?:curly )?brace', '}'],
    ['open (?:double )?quote', '“'],
    ['close (?:double )?quote', '”'],
    ['bullet point|next bullet', '\n- '],
    ['ampersand', '&'],
    ['at sign', '@'],
    ['forward slash', '/'],
    ['backslash', '\\'],
    ['underscore', '_'],
    ['hyphen', '-'],
  ],
  hi: [
    ['नया पैराग्राफ|नया अनुच्छेद|naya paragraph', '\n\n'],
    ['नई लाइन|अगली लाइन|नई पंक्ति|na[iy]i? line|agli line', '\n'],
    ['पूर्ण विराम|purn viram', '।'],
    ['अल्प विराम|अल्पविराम', ','],
    ['प्रश्न चिह्न|सवालिया निशान', '?'],
  ],
  es: [
    ['nuevo párrafo', '\n\n'],
    ['nueva línea|salto de línea', '\n'],
    ['signo de interrogación', '?'],
    ['punto final', '.'],
  ],
  fr: [
    ['nouveau paragraphe', '\n\n'],
    ['nouvelle ligne|à la ligne', '\n'],
    ['point d’interrogation|point d\\x27interrogation', '?'],
    ['virgule', ','],
  ],
  de: [
    ['neuer absatz', '\n\n'],
    ['neue zeile', '\n'],
    ['fragezeichen', '?'],
    ['komma', ','],
  ],
  pt: [
    ['novo parágrafo', '\n\n'],
    ['nova linha', '\n'],
    ['ponto de interrogação', '?'],
    ['vírgula', ','],
  ],
  ko: [
    ['새 문단', '\n\n'],
    ['새 줄|다음 줄', '\n'],
    ['물음표', '?'],
  ],
  zh: [
    ['新段落', '\n\n'],
    ['换行|換行', '\n'],
    ['问号|問號', '？'],
    ['句号|句號', '。'],
    ['逗号|逗號', '，'],
  ],
  ja: [
    ['新しい段落', '\n\n'],
    ['改行', '\n'],
    ['句点', '。'],
    ['読点', '、'],
  ],
};

function commandsFor(text, lang, english) {
  const active = lang === 'auto' ? Object.keys(markers) : [lang];
  if (english && lang !== 'auto' && lang !== 'en') active.push('en');
  for (const locale of active) {
    if (!Object.hasOwn(markers, locale)) continue;
    for (const [phrase, symbol] of markers[locale]) {
      const cjk = locale === 'ja' || locale === 'zh';
      const expression = cjk ? phrase : '(?<!' + word + ')(?:' + phrase + ')(?!' + word + ')';
      text = text.replace(new RegExp(expression, 'giu'), () => symbol);
    }
  }
  return text
    .replace(/[ \t]+([.,;:?!。，、？।)\]}”])/gu, '$1')
    .replace(/([([{“@])[ \t]+/g, '$1')
    .replace(/([.,?!])\1(?=\s|$)/g, '$1')
    .replace(/(\S)[ \t]+([_/\\-])[ \t]+/g, '$1$2');
}

const host =
  '[a-z0-9-]+(?: dot [a-z0-9-]+){0,3} dot (?:co\\.uk|com|net|org|dev|io|ai|app|co|edu|me|in|uk|de|tech|gov)';
const email = new RegExp(
  '\\b([\\w-]+(?:(?: dot | underscore | plus |\\.)[\\w-]+){0,4}) (?:at|at sign) (' +
    host +
    '|[a-z0-9.-]+\\.[a-z]{2,})\\b',
  'gi',
);
const website = new RegExp(
  '\\b(?:(https?) (?:colon )?(?:slash slash |double slash ))?(' + host + ')((?: slash [\\w-]+)*)\\b',
  'gi',
);
function addresses(text, hide) {
  const join = (s) =>
    s
      .replace(/ dot /gi, '.')
      .replace(/ underscore /gi, '_')
      .replace(/ plus /gi, '+');
  return text
    .replace(email, (raw, user, domain) => {
      if (
        /^(?:i|am|is|are|me|us|you|look|meet|available|here|found|work|visit|more|see|sign|go|online|details)$/i.test(
          user,
        )
      )
        return raw;
      return hide(join(user) + '@' + join(domain).toLowerCase());
    })
    .replace(website, (_, protocol, domain, path) =>
      hide(
        (protocol ? protocol.toLowerCase() + '://' : '') +
          join(domain).toLowerCase() +
          path.replace(/ slash /gi, '/'),
      ),
    );
}

function codeCommands(text, hide) {
  // An explicit "end case" allows more words to follow the identifier.
  text = text.replace(
    /\b(camel|snake|kebab|pascal) case ([\p{L}\p{N} ]+?)(?: end case\b|(?=[,.]|$| (?:open|close|equals|new line)\b))/giu,
    (_, kind, phrase) => {
      const parts = phrase.toLowerCase().trim().split(/ +/);
      if (/snake|kebab/i.test(kind)) return hide(parts.join(/^s/i.test(kind) ? '_' : '-'));
      return hide(parts.map((s, i) => (i || /^p/i.test(kind) ? capitalize(s) : s)).join(''));
    },
  );
  return text
    .replace(/\b(?:strictly equals|triple equals)\b/gi, '===')
    .replace(/\bdouble equals\b/gi, '==')
    .replace(/\bequals\b/gi, '=')
    .replace(/\bfat arrow\b/gi, '=>')
    .replace(/\bdot\b/gi, '.')
    .replace(/\bhash sign\b/gi, '#')
    .replace(/\bbacktick\b/gi, '\x60');
}

function markdown(text, hide, reveal) {
  return text.replace(/\b(bold|italic|inline code) (.+?) end \1\b/gi, (_, mode, phrase) => {
    const mark = { bold: '**', italic: '*', 'inline code': '\x60' }[mode.toLowerCase()];
    return hide(mark + reveal(phrase) + mark);
  });
}

const sequences = [
  ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'],
  ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'],
  Array.from({ length: 10 }, (_, i) => String(i + 1)),
];

function detectList(line) {
  for (const sequence of sequences) {
    const pattern = new RegExp('(?:^|[ ,;:])(?:number )?(' + sequence.join('|') + ')[.,:)]? +', 'gi');
    const points = [];
    for (const match of line.matchAll(pattern)) {
      if (match[1].toLowerCase() === sequence[points.length]) points.push(match);
    }
    if (points.length < 2) continue;
    const lead = line.slice(0, points[0].index + (points[0][0].startsWith(':') ? 1 : 0)).trim();
    const explicit = /(?:\blist(?: is)?|:)$/i.test(lead) || /number |^\s*1[.)]/i.test(points[0][0]);
    if (!explicit && (lead || points.length < 3)) continue;
    const items = points.map(({ index, 0: marker }, i) =>
      line
        .slice(index + marker.length, points[i + 1]?.index)
        .trim()
        .replace(/[,;]$/, '')
        .replace(/,? and$/i, ''),
    );
    if (items.some((s) => !s || /[.?!]\s/.test(s) || /^(?:hundred|thousand|million|billion)\b/i.test(s)))
      continue;
    return (
      (lead ? lead.replace(/[: ,]+$/, '') + ':\n' : '') +
      items.map((s, i) => i + 1 + '. ' + capitalize(s)).join('\n')
    );
  }
  return line;
}

function cleanFillers(text) {
  const cleaned = text
    .replace(/(^|, *| +)(?:(?:u+h+|u+m+|uhm+|er+m+)(?:[, ]+|(?=[.!?]?$)))+/gim, (match, prefix) =>
      prefix.includes(',') ? ', ' : prefix ? ' ' : '',
    )
    .replace(/ +([.!?])/g, '$1')
    .replace(/(^|[ \t])[,;] +/gm, '$1')
    .replace(/, *([.?!])/g, '$1');
  return cleaned !== text && /^[.!?,\s]*$/.test(cleaned) ? '' : cleaned;
}

function fixEnglish(text, lang) {
  if (lang === 'en') text = text.replace(/\b(im|ive)\b/g, (s) => (s === 'im' ? "I'm" : "I've"));
  return text
    .replace(/\bi\b/g, 'I')
    .replace(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/g, capitalize)
    .replace(
      /\b(don|didn|doesn|won|wouldn|couldn|shouldn|haven|hasn|hadn|isn|aren|weren|wasn|mustn|can)t\b/gi,
      "$1't",
    )
    .replace(/\b(you|they)re\b/gi, "$1're")
    .replace(/\b(you|they|we)ve\b/gi, "$1've")
    .replace(/\bi(['’](?:d|m|ll|ve))\b/gi, 'I$1');
}

function formal(text) {
  const forms = [
    ["i['’]m", 'I am'],
    ["can['’]t", 'cannot'],
    ["won['’]t", 'will not'],
    ["(\\w+)n['’]t", '$1 not'],
    ["(we|they|you)['’]re", '$1 are'],
    ["(i|you|they|we)['’]ve", '$1 have'],
    ["(i|you|they|we|he|she)['’]ll", '$1 will'],
  ];
  for (const [pattern, replacement] of forms)
    text = text.replace(new RegExp('\\b' + pattern + '\\b', 'gi'), replacement);
  return text;
}

function emailLayout(text) {
  return text
    .replace(
      /^(hi|hello|dear|hey|good morning|good afternoon|good evening),? ([\p{L}\p{M}\p{Co}'-]+(?: [\p{L}\p{M}\p{Co}'-]+(?=[,!]))?)[,.!]?\s+(?=\S)/iu,
      (raw, greeting, who) => {
        if (/^(?:can|could|did|do|how|this|what|would|please|will|thanks|there's|i|you|we)\b/i.test(who))
          return raw;
        return (
          capitalize(greeting) +
          ' ' +
          (/^(all|team|everyone)$/i.test(who) ? who : capitalize(who)) +
          ',\n\n'
        );
      },
    )
    .replace(
      /([.!?]|,?) +((?:best|kind|warm) regards|regards|sincerely|cheers|all the best|talk soon|take care|thank you|thanks)(?:(,? +)([\p{L}][\p{L}\p{M}'-]+))?([.!]?)$/iu,
      (_, mark, close, space, sender, ending) => {
        const prefix = (mark === ',' ? '' : mark) + '\n\n' + capitalize(close);
        if (!sender) return prefix;
        // Preserve a continuation like “thanks again” on the closing line.
        if (/^(for|you|everyone|all|again|so)$/i.test(sender)) return prefix + space + sender + ending;
        return prefix + ',\n' + capitalize(sender);
      },
    );
}

const DISCOURSE_START =
  /^(?:on another note|moving on(?: to)?|shifting gears|separately|another thing|one more thing|on a related note|switching topics|as for|in summary|to summarize|in conclusion|to wrap up|overall|bottom line|in short)\b/i;
const INCOMPLETE_END = /\b(?:um|uh|erm|and|but|or|because|so|to|of|with|the|a|an|for|that|which)$/i;
const wordCount = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);

const paragraphStyle = (style) => ['natural', 'formal', 'email', 'prompt'].includes(style);

// Each pair of neighboring words identifies a possible break. Repeated
// pairs are ambiguous after a correction shortens or expands the transcript.
function uniqueBoundaries(text) {
  const positions = new Map();
  const words = text.split(' ');
  let offset = 0;
  for (let i = 1; i < words.length; i++) {
    offset += words[i - 1].length;
    const pair = (words[i - 1] + ' ' + words[i]).toLowerCase();
    positions.set(pair, positions.has(pair) ? -1 : offset);
    offset++;
  }
  return positions;
}

// Only use the recognizer’s segments for timing. Corrections, dictionary
// entries and commands may have changed the words.
function pauseBreaks(text, segments, source = text) {
  if (!Array.isArray(segments) || segments.length < 2 || text.length < 40) return text;
  // A pause within a numbered or bulleted item must not split the item.
  if (text.split('\n').some((line) => listPrefix.test(line))) return text;
  const parts = Array.from(segments, (part) => (typeof part?.text === 'string' ? part.text.trim() : ''));
  const original = source.trim();
  if (parts.some((part) => !part) || parts.join(' ') !== original) return text;

  let gaps = new Set();
  let offset = 0;
  let words = 0;
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i - 1];
    offset += prev.length;
    words += wordCount(prev);
    const gap = segments[i].gapBeforeMs;
    const terminal = /[.!?।。！？]["”’)]*$/u.test(prev);
    if (
      words >= 8 &&
      Number.isFinite(gap) &&
      !INCOMPLETE_END.test(prev.replace(/[.!?,;:]+$/, '')) &&
      (gap >= 2500 || (terminal && gap >= 2000))
    ) {
      gaps.add(offset);
      words = 0;
    }
    offset++;
  }
  if (!gaps.size) return text;

  // Cleanup can shift offsets or replace a phrase spanning two chunks.
  // Project only unambiguous breaks onto the cleaned and still masked text.
  if (text !== original) {
    const cleaned = uniqueBoundaries(text);
    const mapped = new Set();
    for (const [pair, index] of uniqueBoundaries(original)) {
      const position = cleaned.get(pair);
      if (gaps.has(index) && position > 0) mapped.add(position);
    }
    gaps = mapped;
  }
  return text.replace(/ /g, (_, index) => (gaps.has(index) ? '\n\n' : ' '));
}

export function smartParagraphs(text, { style = 'natural', autoParagraphs = true, segments = null } = {}) {
  if (!autoParagraphs || !paragraphStyle(style) || !text || text.length < 40) return text;
  const working = pauseBreaks(text, segments);

  // Split prose paragraphs on topic-shift cues and wall-of-text length bounds.
  const out = [];
  for (const block of working.split(/\n{2,}/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    if (/\n/.test(trimmed) || listPrefix.test(trimmed)) {
      out.push(trimmed);
      continue;
    }
    const sentences = trimmed.split(/(?<=[.!?।。！？])\s+(?=\S)/u);
    if (sentences.length < 2) {
      out.push(trimmed);
      continue;
    }
    let current = [];
    let curWords = 0;
    let remainingWords = wordCount(trimmed);
    for (const s of sentences) {
      const sw = wordCount(s);
      const isShift = curWords >= 15 && DISCOURSE_START.test(s);
      const tooLong = current.length >= 4 || curWords >= 85;
      if (current.length && (isShift || (tooLong && curWords >= 45 && remainingWords >= 12))) {
        out.push(current.join(' '));
        current = [s];
        curWords = sw;
      } else {
        current.push(s);
        curWords += sw;
      }
      remainingWords -= sw;
    }
    if (current.length) out.push(current.join(' '));
  }
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n');
}

const excitedStop = /\b(?:not|never|unfortunately|sorry|issue|error|bug|failed|problem|bad|wrong|cancelled|delayed|died|broken)\b/i;

const question =
  /^(?:who|where|what|why|when|how|which|can|could|do|did|are|would|will|should|is|does|have|has)\b\s+(?:do|does|did|can|could|would|should|are|is|have|has|will|i|you|he|she|we|they|it|this|that|there|the)\b/i;
const listPrefix = /^(?:[-*•]|\d+[.)])\s+/;
function sentence(line, { style, lang, english, reveal }) {
  if (!line || line.startsWith('#')) return line;
  if (listPrefix.test(line))
    return line
      .replace(listPrefix, (prefix) => prefix + '\n')
      .split('\n')
      .map(capitalize)
      .join('');
  const visible = reveal(line);
  // Don't alter a stand-alone literal, code identifier, snippet or link.
  if (/^\p{Co}$/u.test(line)) return line;
  if (style === 'very_casual') {
    // Lowercase sentence starts (preserve acronyms/code literals/I) and drop trailing period.
    line = line.replace(/(^|[.!?]\s+)(\p{Lu})(?=\p{Ll})/gu, (_, boundary, c) => boundary + c.toLowerCase());
    if (!/\b[A-Z]\.$/.test(line)) line = line.replace(/\.$/, '');
    if (english && question.test(line) && !/[?!]$/.test(visible)) return line + '?';
    return line;
  }
  const short = style === 'casual' && line.split(/\s+/).length <= 10;
  line = line.replace(
    /(^|[.!?。！？।]\s+)(\S+)/gu,
    (_, boundary, token) => boundary + capitalize(token),
  );
  if (short && !/\b[A-Z]\.$/.test(line)) line = line.replace(/\.$/, '');
  if (/[\p{P}\p{S}]["”’)\]}]*$/u.test(visible) && !/[%€$]$/.test(visible)) {
    if (style === 'excited' && english && !question.test(line) && !excitedStop.test(visible)) {
      return line.replace(/\.$/, '!');
    }
    return line;
  }
  const cjk =
    lang === 'ja' ||
    lang === 'zh' ||
    /[\p{Script=Han}\p{Script=Kana}\p{Script=Hiragana}]$/u.test(visible);
  if (cjk) return line + '。';
  if (english && question.test(line)) return line + '?';
  if (short) return line;
  if (style === 'excited' && english && !excitedStop.test(visible)) return line + '!';
  return line + (/[\p{Script=Devanagari}]$/u.test(visible) ? '।' : '.');
}

function toList(text, numbered) {
  let rows = text.trim().split(/\n+/);
  if (rows.length === 1) {
    rows = rows[0].split(/(?<=[.!?।。！？])\s+|;\s*/u);
    if (rows.length === 1 && numbered) rows = rows[0].split(/,\s+/);
  }
  return rows
    .map((s) => s.trim().replace(listPrefix, ''))
    .filter(Boolean)
    .map((s, i) => (numbered ? i + 1 + '. ' : '- ') + capitalize(s))
    .join('\n');
}

/**
 * Format an ASR transcript. Defaults: natural, auto, all five switches on.
 * Dictionary and snippet entries are {from, to}. Snippets take precedence.
 * Verbatim bypasses every step including trim, commands and substitutions.
 */
export function formatText(input, options = {}) {
  const source = String(input ?? '');
  const {
    style = 'natural',
    language = 'auto',
    fillers = true,
    corrections = true,
    punctuation = true,
    lists = true,
    voiceCommands = true,
  } = options;
  if (style === 'verbatim' || !source) return source;
  if (!source.trim()) return '';
  const lang = language.toLowerCase().split(/[-_]/)[0];
  const english = ['en', 'auto', 'hi', 'hinglish'].includes(lang);
  const { hide, reveal } = literals(source);
  let text = source.replace(/\r\n?/g, '\n');
  if (style !== 'code') text = text.replace(/[ \t]+/g, ' ');
  text = text.replace(
    /(?:https?:\/\/|www\.)[^\s]+|(?<![\w.+-])[\w.+-]{1,64}@[\w.-]{1,255}\.\w+|\x60[^\x60\n]+\x60/gi,
    hide,
  );
  text = personalize(text, options, hide);
  const enter =
    voiceCommands &&
    english &&
    /\b(?:press|hit) enter[.!, ]*$/i.test(text) &&
    !/\b(?:not|never|\w+n['’]?t) +(?:press|hit) enter[.!, ]*$/i.test(text);
  if (enter) text = text.replace(/,? *\b(?:press|hit) enter[.!, ]*$/i, '');
  if (english && voiceCommands) {
    text = markdown(text, hide, reveal);
    text = addresses(text, hide);
    if (style === 'code') text = codeCommands(text, hide);
  }
  let trailingBreak = enter ? '\n' : '';
  if (voiceCommands) {
    text = commandsFor(text, lang, english);
    if (/^\n{1,2}$/.test(text)) return text;
    if (!enter) trailingBreak = text.match(/\n{1,2}$/)?.[0] ?? '';
  }
  if (style === 'code') {
    if (voiceCommands)
      text = text
        .replace(/ *\. */g, '.')
        .replace(/([\w\p{Co}]) +\(/gu, '$1(')
        .replace(/(#+) +/g, '$1');
    return reveal(text.trim()) + trailingBreak;
  }
  if (english) {
    if (fillers) text = cleanFillers(text);
    if (corrections) text = correct(text);
    if (punctuation) text = fixEnglish(numbers(text), lang);
    if (style === 'formal') text = formal(text);
    if (style === 'email') text = emailLayout(text);
  }
  text = compact(text).trim();
  if (lists && english) text = text.split('\n').map(detectList).join('\n');
  const paragraphs =
    (options.autoParagraphs ?? Array.isArray(options.segments)) && paragraphStyle(style);
  if (paragraphs) text = pauseBreaks(text, options.segments, source);
  if (punctuation) {
    text = text
      .split('\n')
      .map((line) => sentence(line, { style, lang, english, reveal }))
      .join('\n');
  }
  if (style === 'notes' && !/^\d+[.)] /m.test(text)) text = toList(text, false);
  if (style === 'prompt')
    text = text.replace(
      /([.!?]) +(?=(?:requirements|constraints|context|output|examples):)/gi,
      '$1\n\n',
    );
  if (paragraphs) text = smartParagraphs(text, { style });
  if (options.targetRole === 'AXSearchField') {
    text = text.replace(/\n+/g, ' ').replace(/ {2,}/g, ' ').trim();
  }
  return reveal(text) + trailingBreak;
}

const transformations = {
  'Clean up': (text) => formatText(text, { voiceCommands: false }),
  'Fix punctuation': (text) =>
    formatText(text, { fillers: false, lists: false, corrections: false, voiceCommands: false }),
  'Make formal': (text) => formatText(text, { style: 'formal', voiceCommands: false }),
  'Make casual': (text) => formatText(text, { style: 'casual', voiceCommands: false }),
  'Bullet list': (text) => toList(text, false),
  'Numbered list': (text) => toList(text, true),
  'Sentence case': (text) =>
    text.replace(
      /(^|[.!?।。！？]\s+|\n)([^\s]+)/gu,
      (_, boundary, token) => boundary + capitalize(token),
    ),
  'Title case': (text) => text.replace(/\p{L}[\p{L}\p{M}'’]*/gu, capitalize),
  Uppercase: (text) => text.toUpperCase(),
  Lowercase: (text) => text.toLowerCase(),
  'Single paragraph': (text) => text.trim().replace(/\s+/g, ' '),
  'Trim spaces': (text) => compact(text).trim(),
};

export const commands = Object.freeze(Object.keys(transformations));

/** Explicit actions only. Unknown instructions are never guessed or executed. */
export function transformText(text, command) {
  const key = commands.find((name) => name.toLowerCase() === String(command).trim().toLowerCase());
  if (!key) throw new RangeError('Unsupported text transformation');
  return transformations[key](String(text ?? ''));
}
