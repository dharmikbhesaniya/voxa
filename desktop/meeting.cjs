'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const LOOPBACK_BIN = () => {
  const packaged = path.join(process.resourcesPath || '', 'desktop/mac/voxa-loopback');
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, 'mac/voxa-loopback');
};

function formatTimestamp(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? pad(h) + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
}

const normalize = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Chronologically merge dual-channel segments ("You" from mic, "Others" from system loopback).
 * Drops likely speaker-bleed duplicates within 1.8 s and merges same-speaker turns within 1.5 s.
 */
function mergeSegments(youSegs = [], othersSegs = []) {
  const tagged = [
    ...youSegs.map((s) => ({ ...s, speaker: 'You' })),
    ...othersSegs.map((s) => ({ ...s, speaker: 'Others' })),
  ]
    .filter((s) => typeof s.text === 'string' && s.text.trim())
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || (a.speaker === 'Others' ? -1 : 1));

  const deduped = [];
  for (const seg of tagged) {
    if (seg.speaker === 'You') {
      const norm = normalize(seg.text);
      const echoed =
        norm.length >= 6 &&
        deduped.some(
          (prev) =>
            prev.speaker === 'Others' &&
            Math.abs(seg.startMs - prev.startMs) <= 1800 &&
            (normalize(prev.text) === norm || normalize(prev.text).includes(norm)),
        );
      if (echoed) continue;
    }
    const last = deduped.at(-1);
    if (last && last.speaker === seg.speaker && seg.startMs - last.endMs <= 1500) {
      last.text = last.text.trim() + ' ' + seg.text.trim();
      last.endMs = Math.max(last.endMs, seg.endMs);
    } else {
      deduped.push({
        startMs: Math.max(0, Math.round(seg.startMs)),
        endMs: Math.max(0, Math.round(seg.endMs)),
        speaker: seg.speaker,
        text: seg.text.trim(),
      });
    }
  }
  return deduped;
}

function formatTranscript(segments = []) {
  return segments.map((s) => '[' + formatTimestamp(s.startMs) + '] ' + s.speaker + ': ' + s.text).join('\n');
}

const STOPWORDS = new Set([
  'the',
  'and',
  'that',
  'this',
  'with',
  'from',
  'have',
  'been',
  'were',
  'will',
  'would',
  'could',
  'should',
  'about',
  'there',
  'their',
  'they',
  'them',
  'just',
  'like',
  'know',
  'think',
  'want',
  'need',
  'some',
  'what',
  'when',
  'where',
  'which',
  'into',
  'more',
  'also',
  'very',
  'then',
  'than',
  'only',
  'really',
  'going',
  'because',
  'yeah',
  'okay',
  'right',
  'good',
  'well',
  'here',
  'make',
  'sure',
  'your',
  'over',
  'does',
  'didn',
]);

const DECISION_RE = /\b(?:decided|agreed|approved|confirmed|let['’]?s go with|stick with|final decision|we chose)\b/i;
const ACTION_RE =
  /\b(?:action item|todo|to-do|follow up|i['’]ll|we['’]ll|will send|will share|will update|will check|need to|needs to|must finish|let['’]s send|let['’]s schedule|can you)\b/i;
const DUE_RE = /\b(?:by\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|next week|end of day|eod|end of week|eow|\d{1,2}\/\d{1,2})|tomorrow|next week)\b/i;

function summarizeDeterministic(segments = [], durationSeconds = 0) {
  const decisions = [];
  const action_items = [];
  const freq = new Map();
  let youTurns = 0;
  let otherTurns = 0;

  for (const seg of segments) {
    if (seg.speaker === 'You') youTurns++;
    else otherTurns++;
    const ts = '[' + formatTimestamp(seg.startMs) + ']';
    const sentences = seg.text.split(/(?<=[.!?।。！？])\s+/u);
    for (const raw of sentences) {
      const s = raw.trim();
      if (!s || s.length < 10) continue;
      if (DECISION_RE.test(s) && decisions.length < 10 && !decisions.includes(s)) decisions.push(s);
      if (ACTION_RE.test(s) && action_items.length < 12) {
        const due = s.match(DUE_RE)?.[0] || null;
        const owner = /\b(?:i['’]ll|i will)\b/i.test(s) ? seg.speaker : null;
        action_items.push({ task: s, owner, due_date: due, source_timestamp: ts });
      }
      for (const word of normalize(s).split(' ')) {
        if (word.length < 4 || STOPWORDS.has(word) || /^\d+$/.test(word)) continue;
        freq.set(word, (freq.get(word) || 0) + 1);
      }
    }
  }

  const key_topics = [...freq.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([word]) => word);

  const mins = Math.max(1, Math.round(durationSeconds / 60));
  const lead = segments.slice(0, 3).map((s) => s.text).join(' ');
  const excerpt = lead.length > 260 ? lead.slice(0, 257).trimEnd() + '…' : lead;
  const parts = [];
  if (otherTurns > 0) {
    parts.push(`Recorded ~${mins} min call (${youTurns} segments from You, ${otherTurns} from Others).`);
  } else {
    parts.push(`Recorded ~${mins} min in-person note (${youTurns} segments).`);
  }
  if (excerpt) parts.push(excerpt);

  return {
    mode: 'local',
    summary: parts.join(' '),
    decisions,
    action_items,
    key_topics,
  };
}

const SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    decisions: { type: 'array', items: { type: 'string' } },
    action_items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          task: { type: 'string' },
          owner: { type: ['string', 'null'] },
          due_date: { type: ['string', 'null'] },
          source_timestamp: { type: ['string', 'null'] },
        },
        required: ['task', 'owner', 'due_date', 'source_timestamp'],
      },
    },
    key_topics: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'decisions', 'action_items', 'key_topics'],
};

function postOllamaJson(body, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 11434,
        path: '/api/chat',
        method: 'POST',
        agent: false,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error('Ollama returned status ' + res.statusCode));
        }
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total > 4 * 1024 * 1024) {
            req.destroy();
            return reject(new Error('Ollama response too large.'));
          }
          chunks.push(c);
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Meeting summary timed out.'));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function summarizeMeeting({ model = '', segments = [], durationSeconds = 0, writer = null }) {
  if (!segments.length) {
    return {
      mode: 'local',
      summary: 'No speech was detected during this recording.',
      decisions: [],
      action_items: [],
      key_topics: [],
    };
  }
  const transcriptText = formatTranscript(segments).slice(0, 60000);
  if (model && !/cloud|ollama\.com/i.test(model)) {
    try {
      // Reuse writer.models() check to guarantee local weights only.
      if (writer) {
        const available = await writer.models();
        if (!available.includes(model)) throw new Error('Selected Ollama model is not installed locally.');
      }
      const res = await postOllamaJson({
        model,
        stream: false,
        think: false,
        options: { temperature: 0 },
        format: SUMMARY_SCHEMA,
        messages: [
          {
            role: 'system',
            content:
              'Extract structured meeting notes strictly from the provided transcript. Do not invent owners, due dates, or decisions; use null when not explicitly stated. Return JSON matching the schema.',
          },
          { role: 'user', content: transcriptText },
        ],
      });
      const parsed = JSON.parse(String(res?.message?.content || '{}'));
      if (
        typeof parsed.summary === 'string' &&
        Array.isArray(parsed.decisions) &&
        Array.isArray(parsed.action_items) &&
        Array.isArray(parsed.key_topics)
      ) {
        return {
          mode: 'ollama:' + model,
          summary: parsed.summary.trim(),
          decisions: parsed.decisions.filter((x) => typeof x === 'string' && x.trim()),
          action_items: parsed.action_items
            .filter((x) => x && typeof x.task === 'string' && x.task.trim())
            .map((x) => ({
              task: x.task.trim(),
              owner: typeof x.owner === 'string' ? x.owner : null,
              due_date: typeof x.due_date === 'string' ? x.due_date : null,
              source_timestamp: typeof x.source_timestamp === 'string' ? x.source_timestamp : null,
            })),
          key_topics: parsed.key_topics.filter((x) => typeof x === 'string' && x.trim()),
        };
      }
    } catch {
      // Fall back cleanly to deterministic extraction below.
    }
  }
  return summarizeDeterministic(segments, durationSeconds);
}

function meetingToMarkdown(meeting) {
  const lines = [
    '# ' + (meeting.title || 'Meeting Notes'),
    '',
    `- **Date:** ${new Date(meeting.time).toLocaleString()}`,
    `- **Duration:** ${Math.max(1, Math.round((meeting.seconds || 0) / 60))} min`,
    meeting.source ? `- **Source:** ${meeting.source}` : null,
    meeting.mode ? `- **Capture:** ${meeting.mode}` : null,
    '',
    '## Summary',
    meeting.summary?.summary || 'No summary available.',
  ].filter((l) => l !== null);

  if (meeting.summary?.decisions?.length) {
    lines.push('', '## Decisions Made');
    for (const d of meeting.summary.decisions) lines.push('- ' + d);
  }
  if (meeting.summary?.action_items?.length) {
    lines.push('', '## Next Steps & Action Items');
    for (const item of meeting.summary.action_items) {
      const meta = [item.owner, item.due_date, item.source_timestamp].filter(Boolean).join(' · ');
      lines.push(`- [ ] ${item.task}${meta ? ` (${meta})` : ''}`);
    }
  }
  if (meeting.summary?.key_topics?.length) {
    lines.push('', '## Key Topics', meeting.summary.key_topics.join(', '));
  }
  if (meeting.segments?.length) {
    lines.push('', '## Transcript', formatTranscript(meeting.segments));
  }
  return lines.join('\n');
}

function createLoopbackRecorder({ onLevel } = {}) {
  let proc = null;
  let chunks = [];
  let totalBytes = 0;
  let remainder = Buffer.alloc(0);
  let peakLevel = 0;
  let ready = false;
  let errorMsg = '';

  function available() {
    return process.platform === 'darwin' && fs.existsSync(LOOPBACK_BIN());
  }

  function start() {
    if (proc) stop();
    if (!available()) return { started: false, error: 'System audio helper is unavailable on this platform.' };
    chunks = [];
    totalBytes = 0;
    remainder = Buffer.alloc(0);
    peakLevel = 0;
    ready = false;
    errorMsg = '';
    try {
      proc = spawn(LOOPBACK_BIN(), [String(process.pid)], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      return { started: false, error: err.message };
    }
    proc.stdout.on('data', (buf) => {
      // Hard RAM cap (~60 min at 16 kHz Float32 mono ≈ 230 MB).
      if (totalBytes >= 16000 * 4 * 3600) return;
      const combined = remainder.length ? Buffer.concat([remainder, buf]) : buf;
      const usable = combined.length - (combined.length % 4);
      if (usable > 0) {
        const slice = Buffer.from(combined.subarray(0, usable));
        chunks.push(slice);
        totalBytes += slice.length;
        // Measure live RMS level for the Others indicator.
        const floats = new Float32Array(slice.buffer, slice.byteOffset, slice.length / 4);
        let power = 0;
        const step = Math.max(1, Math.floor(floats.length / 200));
        let count = 0;
        for (let i = 0; i < floats.length; i += step) {
          power += floats[i] * floats[i];
          count++;
        }
        const level = Math.min(1, Math.sqrt(power / Math.max(1, count)) * 5);
        if (level > peakLevel) peakLevel = level;
        onLevel?.(level);
      }
      remainder = combined.subarray(usable);
    });
    proc.stderr.on('data', (buf) => {
      const text = buf.toString('utf8').trim();
      if (text.startsWith('READY:')) ready = true;
      else if (text.startsWith('ERROR:')) errorMsg = text.slice(6).trim();
    });
    proc.on('exit', () => {
      proc = null;
    });
    return { started: true, error: '' };
  }

  function stop() {
    if (proc) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Already exited.
      }
      proc = null;
    }
    const merged = totalBytes > 0 ? Buffer.concat(chunks, totalBytes) : Buffer.alloc(0);
    const sampleCount = Math.floor(merged.length / 4);
    const samples = new Float32Array(sampleCount);
    if (sampleCount > 0) {
      const view = new Float32Array(merged.buffer, merged.byteOffset, sampleCount);
      samples.set(view);
    }
    for (const c of chunks) c.fill(0);
    merged.fill(0);
    chunks = [];
    totalBytes = 0;
    remainder = Buffer.alloc(0);
    return { samples, peakLevel, ready, error: errorMsg };
  }

  return { available, start, stop };
}

module.exports = {
  createLoopbackRecorder,
  formatTimestamp,
  mergeSegments,
  formatTranscript,
  summarizeDeterministic,
  summarizeMeeting,
  meetingToMarkdown,
};
