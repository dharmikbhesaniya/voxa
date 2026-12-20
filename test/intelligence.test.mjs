import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commands,
  formatText,
  resolveStyle,
  resolveCategory,
  smartParagraphs,
  transformText,
} from '../src/intelligence.mjs';

test('raw transcripts are an exact bypass even with snippets, corrections and commands enabled', () => {
  const text = '  um I kind of like this, actually that\r\nnew line press enter!  ';
  assert.equal(
    formatText(text, { style: 'verbatim', snippets: [{ from: 'this', to: 'replacement' }] }),
    text,
  );
  assert.equal(formatText(''), '');
});

test('automatic styles match exact executable names, not titles, with explicit overrides', () => {
  assert.equal(resolveStyle('C:\\Apps\\SLACK.EXE'), 'casual');
  assert.equal(resolveStyle('Outlook'), 'email');
  assert.equal(resolveStyle('WindowsTerminal.exe'), 'verbatim');
  assert.equal(resolveStyle('/Applications/Cursor.app'), 'code');
  assert.equal(resolveStyle('ChatGPT'), 'prompt');
  assert.equal(resolveStyle('Outlook', { 'outlook.exe': 'formal' }), 'formal');
  assert.equal(resolveStyle('Notes on Slack'), 'natural');
  assert.equal(resolveStyle('unknown', { unknown: 'invalid' }), 'natural');
});

test('only removes recognized hesitation sounds and preserves hedges, uncertainty and negation', () => {
  assert.equal(formatText('um, I kind of like it'), 'I kind of like it.');
  assert.equal(formatText('i mean i am not sure'), 'I mean I am not sure.');
  assert.equal(formatText('I sort of agree, uh, but not really'), 'I sort of agree, but not really.');
  assert.equal(formatText('um.'), '');
  assert.equal(formatText('um hello', { fillers: false }), 'Um hello.');
});

test('backtracking corrects compatible details without dropping unrelated clauses or time units', () => {
  assert.equal(formatText('coffee at 2, actually 3'), 'Coffee at 3.');
  assert.equal(formatText('make it 4 pm, actually 5, no wait 6'), 'Make it 6 PM.');
  assert.equal(formatText('send it next monday, actually wednesday'), 'Send it next Wednesday.');
  assert.equal(formatText('25%, no wait 30%'), '30%.');
  assert.equal(formatText('make it 25% actually 27.5 percent'), 'Make it 27.5%.');
  assert.equal(formatText('my offer is $1,000, actually 500 dollars'), 'My offer is $500.');
  assert.equal(formatText('the price was $23.00, actually 50'), 'The price was $50.');
  assert.equal(formatText('the red, i mean blue bag'), 'The blue bag.');
  assert.equal(formatText('I may actually march'), 'I may actually march.');
  assert.equal(formatText('I actually want two orders'), 'I actually want two orders.');
  assert.equal(formatText('send it. Scratch that. Hold it.'), 'Hold it.');
  assert.equal(formatText('the cat jumped, scratch that itch'), 'The cat jumped, scratch that itch.');
  assert.equal(
    formatText('coffee at 2, actually 3', { corrections: false }),
    'Coffee at 2, actually 3.',
  );
});

test('smart lists use explicit markers or a three-part sequence', () => {
  assert.equal(formatText('one eggs two milk three bread'), '1. Eggs\n2. Milk\n3. Bread');
  assert.equal(
    formatText('Shopping list: first apples, second oranges'),
    'Shopping list:\n1. Apples\n2. Oranges',
  );
  assert.equal(formatText('one item for two people'), 'One item for two people.');
  assert.equal(
    formatText('one hundred two hundred three hundred'),
    'One hundred two hundred three hundred.',
  );
  assert.equal(
    formatText('one eggs two milk three bread', { lists: false }),
    'One eggs two milk three bread.',
  );
});

test('break and Enter commands are text operations only, never implicitly triggered by a negation', () => {
  assert.equal(formatText('hello comma how are you question mark'), 'Hello, how are you?');
  assert.equal(formatText('hello new paragraph thanks'), 'Hello.\n\nThanks.');
  assert.equal(formatText('new line'), '\n');
  assert.equal(formatText('hello new line'), 'Hello.\n');
  assert.equal(formatText('press enter'), '\n');
  assert.equal(formatText('send it, press enter!'), 'Send it.\n');
  assert.equal(formatText('do not press enter'), 'Do not press enter.');
  assert.equal(formatText('don’t hit enter'), 'Don’t hit enter.');
  assert.equal(formatText('press enter to continue'), 'Press enter to continue.');
  assert.equal(formatText('new line press enter', { voiceCommands: false }), 'New line press enter.');
  assert.equal(formatText('a new line of work'), 'A new line of work.');
});

test('dictionary matches whole phrases, expensive regex characters and Unicode boundaries literally', () => {
  const dictionary = [
    { from: 'go', to: 'Go' },
    { from: 'go lang', to: 'GoLang' },
    { from: 'c++', to: 'C++' },
    { from: 'a.b', to: '$&' },
    { from: 'Git', to: 'git' },
    { from: 'शब्द', to: 'शब्दावली' },
    { from: '这里', to: '這裡' },
  ];
  assert.equal(formatText('GO LANG and c++', { dictionary }), 'GoLang and C++');
  assert.equal(formatText('a.b', { dictionary }), '$&');
  assert.equal(formatText('git and GitHub', { dictionary }), 'git and GitHub.');
  assert.equal(formatText('मेरे शब्द और शब्दकोश', { dictionary }), 'मेरे शब्दावली और शब्दकोश।');
  assert.equal(formatText('我在这里', { language: 'zh', dictionary }), '我在這裡。');
});

test('snippet output is literal even inside markup and cannot trigger commands or further substitutions', () => {
  const snippet = 'new line\n$& my name press enter';
  const options = {
    snippets: [{ from: 'my card', to: snippet }],
    dictionary: [
      { from: 'my name', to: 'Alex' },
      { from: 'my card', to: 'override' },
    ],
  };
  assert.equal(formatText('my card', options), snippet);
  assert.equal(formatText('bold my card end bold', options), '**' + snippet + '**');
  assert.equal(formatText('italic https://example.com end italic'), '*https://example.com*');
  assert.equal(formatText('\ue000 my name', { ...options, style: 'code' }), '\ue000 Alex');
  assert.throws(
    () => formatText('x '.repeat(20), { snippets: [{ from: 'x', to: 'z'.repeat(16000) }] }),
    /too long/,
  );
  // Dynamic snippet variables expand cleanly while staying non-re-entrant.
  const stamp = formatText('stamp', {
    snippets: [{ from: 'stamp', to: '{date} {time} ({weekday})' }],
  });
  assert.match(stamp, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} \([A-Za-z]+\)$/);
});

test('context only restores identifiers that appear in the dictation', () => {
  const options = { context: 'const userId = API_KEY; let otherData = 100;' };
  assert.equal(formatText('add user id and api key', options), 'Add userId and API_KEY.');
  assert.equal(
    formatText('read user id', { ...options, dictionary: [{ from: 'user id', to: 'UserID' }] }),
    'Read UserID.',
  );
  assert.equal(formatText('just this', options), 'Just this.');
});

test('converts units and digit strings without corrupting decimals or larger unsupported amounts', () => {
  assert.equal(formatText('send forty two dollars'), 'Send $42.');
  assert.equal(formatText('my price is 5.25 dollars'), 'My price is $5.25.');
  assert.equal(
    formatText('one hundred and twenty five dollars'),
    'One hundred and twenty five dollars.',
  );
  assert.equal(formatText('thirty point five per cent'), '30.5%.');
  assert.equal(formatText('digits zero four five six'), '0456.');
  assert.equal(formatText('ten pounds'), '10 pounds.');
});

test('preserves literal URLs, converts spoken addresses and avoids leading prepositions', () => {
  assert.equal(formatText('https://example.com/um'), 'https://example.com/um');
  assert.equal(formatText('john dot smith plus alpha at foo dot dev'), 'john.smith+alpha@foo.dev');
  assert.equal(formatText('https colon slash slash demo dot io slash docs'), 'https://demo.io/docs');
  assert.equal(formatText('meet at example.com'), 'Meet at example.com.');
  assert.equal(formatText('foo@bar.org'), 'foo@bar.org');
});

test('code and prompt formatting distinguish identifiers from ordinary prose', () => {
  const code = (value) => formatText(value, { style: 'code' });
  assert.equal(code('camel case get user id open parenthesis close parenthesis'), 'getUserId()');
  assert.equal(code('snake case max width end case equals 100'), 'max_width = 100');
  assert.equal(code('user dot id strictly equals 42 press enter'), 'user.id === 42\n');
  assert.equal(code('pascal case credit card'), 'CreditCard');
  assert.equal(code('kebab case sign up'), 'sign-up');
  assert.equal(
    formatText('build it. requirements: no tracking', { style: 'prompt' }),
    'Build it.\n\nRequirements: no tracking.',
  );
});

test('spoken punctuation for Hindi, mixed Hindi-English, Chinese, Japanese and European languages', () => {
  assert.equal(
    formatText('नेहा को कॉल करो नई लाइन धन्यवाद', { language: 'hi' }),
    'नेहा को कॉल करो।\nधन्यवाद।',
  );
  assert.equal(formatText('Aaj milte hain nayi line kal', { language: 'hi' }), 'Aaj milte hain.\nKal.');
  assert.equal(formatText('程序换行文本', { language: 'zh' }), '程序。\n文本。');
  assert.equal(formatText('東京改行京都', { language: 'ja' }), '東京。\n京都。');
  assert.equal(formatText('bonjour nouvelle ligne salut', { language: 'fr' }), 'Bonjour.\nSalut.');
  assert.equal(formatText('mañana nueva línea adiós', { language: 'es-MX' }), 'Mañana.\nAdiós.');
  assert.equal(formatText('Ich wohne im Harz'), 'Ich wohne im Harz.');
  assert.equal(formatText('new line', { language: 'de' }), 'New line.');
});

test('styles preserve meaning with simple deterministic edits', () => {
  assert.equal(formatText('i cant finish my work', { style: 'formal' }), 'I cannot finish my work.');
  assert.equal(
    formatText('hi bob, i will be late thanks', { style: 'email' }),
    'Hi Bob,\n\nI will be late.\n\nThanks.',
  );
  assert.equal(formatText('hi, can you help', { style: 'email' }), 'Hi, can you help.');
  assert.equal(
    formatText('someone called. call back.', { style: 'notes' }),
    '- Someone called.\n- Call back.',
  );
  assert.equal(formatText('sounds good.', { style: 'casual' }), 'Sounds good');
  assert.equal(formatText('what is your email'), 'What is your email?');
});

test('explicit transformations allow only supported operations', () => {
  for (const command of commands) assert.equal(typeof transformText('some text', command), 'string');
  assert.equal(transformText('first, second', 'numbered LIST'), '1. First\n2. Second');
  assert.equal(transformText('foo\nbar', 'single paragraph'), 'foo bar');
  assert.equal(transformText('new line press enter', 'Clean up'), 'New line press enter.');
  assert.equal(transformText('very   good', 'Trim spaces'), 'very good');
  assert.throws(() => transformText('text', 'unknown request'), RangeError);
});

test('app/domain taxonomy recognizes bundle IDs, browser hosts, and new style presets', () => {
  assert.equal(resolveStyle({ app: 'Google Chrome', bundleId: 'com.google.Chrome', domain: 'mail.google.com' }), 'email');
  assert.equal(resolveStyle({ app: 'Safari', bundleId: 'com.apple.Safari', domain: 'web.whatsapp.com' }), 'very_casual');
  assert.equal(resolveStyle({ app: 'Arc', bundleId: 'company.thebrowser.Browser', domain: 'chatgpt.com' }), 'prompt');
  assert.equal(resolveStyle({ app: 'Slack', bundleId: 'com.tinyspeck.slackmacgap' }), 'casual');
  assert.equal(resolveStyle({ app: 'Antigravity IDE', bundleId: 'com.google.antigravity' }), 'code');
  assert.equal(resolveStyle({ app: 'Google Chrome', domain: 'docs.google.com' }), 'notes');
  assert.equal(
    resolveStyle({ app: 'Chrome', domain: 'mail.google.com' }, { 'mail.google.com': 'formal' }),
    'formal',
  );
  assert.equal(resolveCategory({ domain: 'claude.ai' }), 'AI');
  assert.equal(resolveCategory({ domain: 'web.whatsapp.com' }), 'Personal messaging');
  assert.equal(resolveCategory({ bundleId: 'com.microsoft.teams2' }), 'Work messaging');
  assert.equal(resolveCategory({ domain: 'mail.google.com' }), 'Email');
  assert.equal(resolveCategory({ domain: 'docs.google.com' }), 'Document');
  assert.equal(resolveCategory({ bundleId: 'com.microsoft.VSCode' }), 'Code');
  assert.equal(resolveCategory({ app: 'UnknownApp' }), 'Other');

  assert.equal(formatText('Heading out now.', { style: 'very_casual' }), 'heading out now');
  assert.equal(formatText('Great work today.', { style: 'excited' }), 'Great work today!');
  assert.equal(formatText('Sorry there was an error.', { style: 'excited' }), 'Sorry there was an error.');
  assert.equal(
    formatText('hi alex the build is ready best regards dharmik', { style: 'email' }),
    'Hi Alex,\n\nThe build is ready.\n\nBest regards,\nDharmik.',
  );
});

test('smartParagraphs splits on silence gaps, topic-shift cues, and long prose with guards', () => {
  const byGap = smartParagraphs('First paragraph has enough words to stand alone.', {
    style: 'natural',
    segments: [
      { text: 'First paragraph has enough words to stand alone.', gapBeforeMs: 0 },
      { text: 'Second paragraph begins after a long pause.', gapBeforeMs: 2800 },
    ],
  });
  assert.equal(byGap, 'First paragraph has enough words to stand alone.\n\nSecond paragraph begins after a long pause.');

  const incomplete = smartParagraphs('We went to the store because', {
    style: 'natural',
    segments: [
      { text: 'We went to the store because', gapBeforeMs: 0 },
      { text: 'we needed fresh coffee beans today.', gapBeforeMs: 3000 },
    ],
  });
  assert.ok(!incomplete.includes('\n\n'));

  const topic = smartParagraphs(
    'We reviewed the entire launch checklist for the new release today and every test passed without any issues. On another note, the marketing team needs updated screenshots before Friday morning.',
    { style: 'natural' },
  );
  assert.equal(
    topic,
    'We reviewed the entire launch checklist for the new release today and every test passed without any issues.\n\nOn another note, the marketing team needs updated screenshots before Friday morning.',
  );

  assert.equal(formatText('a b c', { style: 'verbatim', autoParagraphs: true }), 'a b c');
  assert.equal(
    formatText('hello world\nsecond line', { targetRole: 'AXSearchField', style: 'natural' }),
    'Hello world. Second line.',
  );
});
