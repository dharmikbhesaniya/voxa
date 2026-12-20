import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimestamp,
  mergeSegments,
  formatTranscript,
  summarizeDeterministic,
  meetingToMarkdown,
} from '../desktop/meeting.cjs';

test('formatTimestamp renders MM:SS and HH:MM:SS cleanly', () => {
  assert.equal(formatTimestamp(0), '00:00');
  assert.equal(formatTimestamp(65000), '01:05');
  assert.equal(formatTimestamp(3661000), '01:01:01');
});

test('mergeSegments orders chronologically, deduplicates echo bleed, and merges close same-speaker turns', () => {
  const merged = mergeSegments(
    [
      { startMs: 1200, endMs: 3200, text: 'Let us ship on Friday.' },
      { startMs: 5000, endMs: 6500, text: 'Sounds good.' },
      { startMs: 7200, endMs: 9000, text: 'I will prepare the notes.' },
    ],
    [
      { startMs: 1000, endMs: 3000, text: 'Let us ship on Friday.' }, // bleed duplicate of You
      { startMs: 12000, endMs: 14000, text: 'Agreed, let us go with that plan.' },
    ],
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[0].speaker, 'Others');
  assert.equal(merged[1].speaker, 'You');
  assert.equal(merged[1].text, 'Sounds good. I will prepare the notes.');
  assert.equal(merged[2].speaker, 'Others');
  assert.match(formatTranscript(merged), /\[00:01\] Others:/);
  assert.match(formatTranscript(merged), /\[00:05\] You: Sounds good\. I will prepare the notes\./);
});

test('summarizeDeterministic extracts decisions, action items, timestamps, and key topics', () => {
  const segments = [
    {
      startMs: 2000,
      endMs: 8000,
      speaker: 'Others',
      text: 'We agreed to launch the mobile update on Friday. The mobile update looks solid.',
    },
    {
      startMs: 9000,
      endMs: 14000,
      speaker: 'You',
      text: "I'll send the release checklist by Thursday. The release checklist covers signing.",
    },
  ];
  const summary = summarizeDeterministic(segments, 180);
  assert.equal(summary.mode, 'local');
  assert.equal(summary.decisions.length, 1);
  assert.match(summary.decisions[0], /agreed to launch/i);
  assert.equal(summary.action_items.length, 1);
  assert.equal(summary.action_items[0].owner, 'You');
  assert.equal(summary.action_items[0].due_date, 'by Thursday');
  assert.equal(summary.action_items[0].source_timestamp, '[00:09]');
  assert.ok(summary.key_topics.includes('mobile') || summary.key_topics.includes('update'));

  const md = meetingToMarkdown({
    title: 'Weekly Sync',
    time: 1700000000000,
    seconds: 180,
    source: 'Google Meet',
    mode: 'Mic + System audio',
    segments,
    summary,
  });
  assert.match(md, /# Weekly Sync/);
  assert.match(md, /## Decisions Made/);
  assert.match(md, /## Next Steps & Action Items/);
  assert.match(md, /## Transcript/);
});
