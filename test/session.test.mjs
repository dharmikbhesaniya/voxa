import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialData,
  historyEntry,
  prune,
  count,
  speechOptions,
  transcript,
  directCommand,
  editSelection,
  correction,
  parseTriggerKeywords,
  extractTriggerEnter,
} from '../src/session.mjs';

test('new sessions opt out of retention, third-party processing and external input', () => {
  const first = initialData();
  const { settings } = first;
  assert.equal(settings.history, 'off');
  assert.equal(settings.writer, '');
  assert.equal(settings.macKey, 'Fn');
  for (const key of ['stats', 'paste', 'clipboardFallback', 'macFn', 'selection', 'autoRewrite'])
    assert.equal(settings[key], false);
  first.notes.push({ text: 'private' });
  settings.history = 'keep';
  const second = initialData();
  assert.equal(second.settings.history, 'off');
  for (const key of ['dictionary', 'snippets', 'notes', 'stats', 'history'])
    assert.deepEqual(second[key], []);
});

test('restoring partial preferences keeps defaults and ignores extraneous session and invalid list data', () => {
  const data = initialData({
    settings: { language: 'fr' },
    notes: [{ text: 'saved' }],
    stats: null,
    dictionary: 7,
    snippets: 'broken',
    history: {},
    context: 'temporary',
    selection: 'private',
    audio: 'temporary',
  });
  assert.equal(data.settings.language, 'fr');
  assert.equal(data.settings.history, 'off');
  assert.deepEqual(data.notes, [{ text: 'saved' }]);
  for (const key of ['dictionary', 'snippets', 'stats', 'history']) assert.deepEqual(data[key], []);
  for (const key of ['context', 'selection', 'audio']) assert.ok(!Object.hasOwn(data, key));
});

test('one-day retention expires the exact cutoff and leaves notes and counters untouched', () => {
  const now = Date.UTC(2026, 2, 1);
  const cutoff = now - 86400000;
  const history = [now, cutoff + 1, cutoff, cutoff - 1].map((time) => ({ time, text: 'dictation' }));
  const data = initialData({
    settings: { history: 'day' },
    history,
    notes: [{ time: cutoff, text: 'saved note' }],
    stats: [{ time: cutoff, words: 2 }],
  });
  assert.equal(prune(data, now), true);
  assert.deepEqual(data.history, history.slice(0, 2));
  assert.equal(prune(data, now), false);
  assert.equal(prune(data, now + 1), true);
  assert.deepEqual(data.history, [history[0]]);
  assert.deepEqual(data.notes, [{ time: cutoff, text: 'saved note' }]);
  assert.deepEqual(data.stats, [{ time: cutoff, words: 2 }]);
});

test('keep survives a long pause but disabling history purges all saved transcripts', () => {
  const data = initialData({ settings: { history: 'keep' }, history: [{ time: 0, text: 'private' }] });
  assert.equal(prune(data), false);
  assert.equal(data.history.length, 1);
  data.settings.history = 'off';
  assert.equal(prune(data), true);
  assert.deepEqual(data.history, []);
  assert.equal(prune(data), false);
});

test('word counts ignore punctuation and emoji and include non-Latin scripts', () => {
  assert.equal(count('🎤 ... !'), 0);
  assert.equal(count('Voxa, धन्यवाद!\nગુજરાતી 25'), 4);
});

test('only user context and desired spellings enter the bounded recognition prompt', () => {
  const data = initialData({
    settings: { model: 'small', language: 'es', translate: true, custom: 'private instruction' },
    dictionary: [
      { from: 'misheard', to: 'Voxa' },
      { from: 'alternate', to: 'Dharmik' },
    ],
    snippets: [{ from: 'signature', to: 'private address' }],
    history: [{ text: 'old transcript' }],
    notes: [{ text: 'meeting notes' }],
  });
  assert.deepEqual(speechOptions(data, 'userId'), {
    model: 'small',
    language: 'es',
    translate: true,
    whisperMode: false,
    prompt: 'userId, Voxa, Dharmik',
  });
  assert.equal(speechOptions(data, 'a'.repeat(2000)).prompt, 'a'.repeat(1024));
  assert.deepEqual(speechOptions(data, 'userId', true), {
    model: 'small',
    language: 'es',
    translate: false,
    whisperMode: false,
    prompt: '',
  });
  data.settings.style = 'verbatim';
  assert.equal(speechOptions(data, 'userId').prompt, '');
  data.settings.model = 'turbo';
  assert.equal(speechOptions(data, '').translate, false);
});

test('automatic app profiles yield to explicit styles and terminal verbatim bypasses personalization', () => {
  const data = initialData({
    settings: { profiles: { 'Slack.exe': 'formal' } },
    dictionary: [{ from: 'vox a', to: 'Voxa' }],
  });
  const text = 'um i cant open vox a';
  assert.deepEqual(transcript(text, data, 'slack', ''), {
    style: 'formal',
    category: 'Work messaging',
    text: 'I cannot open Voxa.',
  });
  assert.deepEqual(transcript(text, data, 'cmd.exe', ''), {
    style: 'verbatim',
    category: 'Terminal',
    text,
  });
  data.settings.style = 'casual';
  assert.deepEqual(transcript(text, data, 'slack', ''), {
    style: 'casual',
    category: 'Work messaging',
    text: "I can't open Voxa",
  });
});

test('translation formats English output without changing the speech language', () => {
  const data = initialData({ settings: { language: 'fr', translate: true } });
  assert.equal(transcript('um hello new line thanks', data, '', '').text, 'Hello.\nThanks.');
  assert.equal(data.settings.language, 'fr');
  data.settings.translate = false;
  assert.equal(transcript('bonjour nouvelle ligne merci', data, '', '').text, 'Bonjour.\nMerci.');
});

test('literal snippets, identifier context and disabled spoken commands work together', () => {
  const data = initialData({
    settings: { voiceCommands: false },
    snippets: [{ from: 'sign off', to: 'new line' }],
  });
  assert.equal(
    transcript('read user id comma sign off', data, '', 'userId').text,
    'Read userId comma new line.',
  );
});

test('direct spoken edits match entire requests and never invoke a writer', async () => {
  assert.equal(directCommand(' Please MAKE THIS FORMAL, '), 'Make formal');
  assert.equal(directCommand('lower case please!'), 'Lowercase');
  for (const phrase of ['constructor', '__proto__', 'make it formal and send', 'please send this']) {
    assert.equal(directCommand(phrase), null);
  }
  const out = await editSelection('one, two', 'number this list', { writer: 'selected' }, '', () =>
    assert.fail('writer called'),
  );
  assert.equal(out, '1. One\n2. Two');
});

test('free-form edits require a selected local writer and forward only the expected request fields', async () => {
  const args = [
    'selected text',
    'make shorter',
    { writer: '', custom: 'unrelated', language: 'de' },
    'context',
  ];
  await assert.rejects(
    editSelection(...args, () => assert.fail('writer called')),
    /Unrecognized command/,
  );
  args[2].writer = 'local-model';
  const calls = [];
  assert.equal(
    await editSelection(...args, async (request) => {
      calls.push(request);
      return 'short';
    }),
    'short',
  );
  assert.deepEqual(calls, [
    { model: 'local-model', instruction: 'make shorter', text: 'selected text', context: 'context' },
  ]);
  await assert.rejects(
    editSelection(...args, async () => {
      throw new Error('unavailable');
    }),
    /unavailable/,
  );
});

test('learning proposes one spelling edit and declines ambiguous or excessive changes', () => {
  assert.deepEqual(correction('Meet Dar Mikh', 'Meet Dar Mikhh.'), { from: 'Mikh', to: 'Mikhh' });
  assert.deepEqual(correction('नमस्ते रीमा', 'नमस्ते सीमा'), { from: 'रीमा', to: 'सीमा' });
  for (const [before, after] of [
    ['', 'new'],
    ['same', 'same!'],
    ['send invoice', 'send new invoice'],
    ['send invoice', 'send'],
    ['two edits', 'both changed'],
    ['v1', 'v2'],
    ['a', 'the'],
    ['name', 'x'.repeat(61)],
    ['a'.repeat(15001) + ' old', 'a'.repeat(15001) + ' new'],
  ])
    assert.equal(correction(before, after), undefined);
});

test('automatic Verbatim app profiles skip hints like manual Verbatim', () => {
  const data = initialData({ dictionary: [{ from: 'heard', to: 'Voxa' }] });
  assert.equal(speechOptions(data, 'name', false, 'cmd.exe').prompt, '');
  assert.equal(speechOptions(data, 'name', false, 'Outlook.exe').prompt, 'name, Voxa');
  data.settings.profiles.outlook = 'verbatim';
  assert.equal(speechOptions(data, 'name', false, 'Outlook.exe').prompt, '');
  assert.deepEqual(initialData().settings.profiles, {});
});

test('trigger keywords match only at end, respect negation, and handle enter-only and press-enter', () => {
  assert.deepEqual(parseTriggerKeywords('enter, Press Enter, send, enter'), [
    'press enter',
    'enter',
    'send',
  ]);
  const on = { macTriggerSubmit: true, macTriggerKeywords: 'enter, press enter, send' };
  const off = { macTriggerSubmit: false, macTriggerKeywords: 'enter, press enter, send' };

  assert.deepEqual(extractTriggerEnter('hello world enter', 'Hello world enter.', on), {
    text: 'Hello world',
    pressEnter: true,
  });
  assert.deepEqual(extractTriggerEnter('hello world send', 'Hello world, send!', on), {
    text: 'Hello world',
    pressEnter: true,
  });
  assert.deepEqual(extractTriggerEnter('hello world press enter', 'Hello world.\n', on), {
    text: 'Hello world.',
    pressEnter: true,
  });
  assert.deepEqual(extractTriggerEnter('enter', 'Enter.', on), {
    text: '',
    pressEnter: true,
  });
  assert.deepEqual(extractTriggerEnter('enter the room', 'Enter the room.', on), {
    text: 'Enter the room.',
    pressEnter: false,
  });
  assert.deepEqual(extractTriggerEnter('meet at the center', 'Meet at the center.', on), {
    text: 'Meet at the center.',
    pressEnter: false,
  });
  assert.deepEqual(extractTriggerEnter("don't send", "Don't send.", on), {
    text: "Don't send.",
    pressEnter: false,
  });
  assert.deepEqual(extractTriggerEnter('please do not enter', 'Please do not enter.', on), {
    text: 'Please do not enter.',
    pressEnter: false,
  });
  assert.deepEqual(
    extractTriggerEnter(
      'I am just checking the key was I added as a feature is working or not enter.',
      'I am just checking the key was I added as a feature is working or not enter.',
      on,
    ),
    {
      text: 'I am just checking the key was I added as a feature is working or not',
      pressEnter: true,
    },
  );
  // Context-aware collocation guards: verb/modal/question phrases must NOT trigger without a pause
  for (const phrase of [
    'I want to send.',
    'I will enter.',
    'Can you send?',
    'Please do not press enter.',
    'We need to send.',
    'Should we enter?',
  ]) {
    assert.deepEqual(extractTriggerEnter(phrase, phrase, on), { text: phrase, pressEnter: false });
  }
  // Sentence break or comma pause turns the trailing word into a command cleanly
  assert.deepEqual(
    extractTriggerEnter('Is it working or not? Enter.', 'Is it working or not? Enter.', on),
    {
      text: 'Is it working or not?',
      pressEnter: true,
    },
  );
  assert.deepEqual(extractTriggerEnter('I want to send it. Send.', 'I want to send it. Send.', on), {
    text: 'I want to send it.',
    pressEnter: true,
  });
  assert.deepEqual(extractTriggerEnter('I will check it, send.', 'I will check it, send.', on), {
    text: 'I will check it',
    pressEnter: true,
  });
  assert.deepEqual(extractTriggerEnter('Do not. Enter.', 'Do not. Enter.', on), {
    text: 'Do not.',
    pressEnter: true,
  });
  assert.deepEqual(extractTriggerEnter('hello world enter', 'Hello world enter.', off), {
    text: 'Hello world enter.',
    pressEnter: false,
  });
});

test('selection edits retain only the finished text while dictated drafts keep undo', () => {
  const edited = { text: 'Approved', time: 42, seconds: 1, aiEdited: true };
  const input = { ...edited, rawText: 'confidential source selection', style: 'command' };
  assert.deepEqual(historyEntry(input), { ...edited, style: 'command' });
  assert.deepEqual(historyEntry({ ...input, style: 'natural' }), { ...input, style: 'natural' });
  assert.equal(Object.hasOwn(historyEntry({ ...input, aiEdited: false }), 'rawText'), false);
});

test('a previously saved selection is removed even when history has no expiration', () => {
  for (const history of ['keep', 'day']) {
    const edited = { text: 'Revised', style: 'command', time: 123, aiEdited: true };
    const dictated = { text: 'Finished', style: 'natural', time: 123, rawText: 'draft' };
    const data = initialData({
      settings: { history },
      history: [{ ...edited, rawText: 'discard this private selection' }, dictated],
    });
    assert.equal(prune(data, 124), true);
    assert.deepEqual(data.history, [edited, dictated]);
    assert.equal(JSON.stringify(data).includes('discard this private selection'), false);
    assert.equal(prune(data, 124), false);
  }
});
