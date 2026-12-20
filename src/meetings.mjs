import { record } from './audio.mjs';
import { speechOptions } from './session.mjs';

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function fmtTime(sec) {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function fmtTs(ms) {
  return '[' + fmtTime(ms / 1000) + ']';
}

export function renderMeetings(container, api) {
  const { data, bridge, icon, save, toast, exportFile, confirm, ready, go } = api;
  const root = el('section', 'voxa-library voxa-meetings');
  container.replaceChildren(root);

  let active = null;
  let detectTimer = null;
  let tickTimer = null;
  let detected = null;
  let loopbackAvailable = false;
  let captureMode = 'call'; // 'call' (Mic + System audio) | 'in-person' (Mic only)

  const header = el('div', 'card meet-card');
  const statusRow = el('div', 'row meet-head');
  const statusCopy = el('div');
  const titleEl = el('h3', '', 'Bot-free meeting notes');
  const subEl = el(
    'p',
    'lib-sub',
    'Records microphone (“You”) and system call audio (“Others”) locally on your device — no bot joins your Google Meet, Zoom, Teams, Webex, or Slack call.',
  );
  statusCopy.append(titleEl, subEl);

  const detectedPill = el('span', 'meet-pill', 'Checking calls…');
  detectedPill.hidden = true;
  statusRow.append(statusCopy, detectedPill);

  const controls = el('div', 'row meet-controls');
  const modeSelect = document.createElement('select');
  modeSelect.id = 'meeting-mode';
  modeSelect.setAttribute('aria-label', 'Capture mode');
  modeSelect.add(new Option('Call (Mic + System audio)', 'call'));
  modeSelect.add(new Option('In-person (Mic only)', 'in-person'));
  modeSelect.value = captureMode;
  modeSelect.onchange = () => {
    captureMode = modeSelect.value;
    syncMeters();
  };

  const actionBtn = el('button', 'btn primary', 'Start meeting notes');
  actionBtn.type = 'button';
  const cancelBtn = el('button', 'btn flat', 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.hidden = true;
  const timerEl = el('span', 'meet-timer', '00:00');
  timerEl.hidden = true;

  const btnGroup = el('div', 'flex');
  btnGroup.append(modeSelect, timerEl, cancelBtn, actionBtn);
  controls.append(btnGroup);

  const meters = el('div', 'meet-meters');
  meters.hidden = true;
  const youBar = el('div', 'meet-meter');
  const youFill = el('div', 'meet-meter-fill');
  youBar.append(el('span', '', 'You (mic)'), Object.assign(el('div', 'meet-meter-track'), {}));
  youBar.lastChild.append(youFill);

  const othersBar = el('div', 'meet-meter');
  const othersFill = el('div', 'meet-meter-fill other');
  othersBar.append(el('span', '', 'Others (system audio)'), el('div', 'meet-meter-track'));
  othersBar.lastChild.append(othersFill);
  meters.append(youBar, othersBar);

  const noteEl = el('p', 'meet-note', '');
  noteEl.hidden = true;

  header.append(statusRow, controls, meters, noteEl);

  const listWrap = el('div', 'lib-rows meet-list');
  root.append(header, listWrap);

  function syncMeters() {
    othersBar.hidden = captureMode !== 'call' || !loopbackAvailable;
  }

  function showNote(msg) {
    noteEl.textContent = msg;
    noteEl.hidden = !msg;
  }

  async function pollDetect() {
    if (!root.isConnected || active) return;
    try {
      const res = await bridge.detectMeeting();
      loopbackAvailable = !!res?.loopbackAvailable;
      detected = res?.meeting || null;
      if (!loopbackAvailable && captureMode === 'call') {
        captureMode = 'in-person';
        modeSelect.value = 'in-person';
        showNote('System audio loopback is unavailable on this platform — using microphone-only mode.');
      }
      if (detected) {
        detectedPill.textContent = detected.name + ' detected';
        detectedPill.hidden = false;
      } else {
        detectedPill.hidden = true;
      }
      syncMeters();
    } catch {
      detectedPill.hidden = true;
    }
  }

  const onOtherLevel = (level) => {
    if (!active || active.mode !== 'call') return;
    const pct = Math.min(100, Math.round((level || 0) * 100));
    othersFill.style.width = pct + '%';
    if (pct > 3) active.sawOthers = true;
  };
  bridge.onMeetingLevel(onOtherLevel);

  async function startMeeting() {
    if (active) return;
    if (!ready()) {
      go('home');
      toast('Download a Whisper speech model first.');
      return;
    }
    if (!(await bridge.mic())) {
      toast('Allow Microphone access in System Settings.');
      return;
    }
    const useLoopback = captureMode === 'call' && loopbackAvailable;
    const controller = new AbortController();
    const session = {
      controller,
      mode: useLoopback ? 'call' : 'in-person',
      source: detected?.name || (useLoopback ? 'Call' : 'In-person'),
      startedAt: Date.now(),
      sawOthers: false,
      recorder: null,
    };
    active = session;
    actionBtn.disabled = true;
    modeSelect.disabled = true;
    cancelBtn.hidden = false;
    timerEl.hidden = false;
    timerEl.textContent = '00:00';
    meters.hidden = false;
    youFill.style.width = '0%';
    othersFill.style.width = '0%';
    syncMeters();
    showNote(
      useLoopback
        ? 'Listening to your mic and system audio locally. Headphones prevent echo.'
        : 'Listening to your microphone locally.',
    );

    try {
      session.recorder = await record({
        deviceId: data.settings.deviceId,
        maxSeconds: 20 * 60,
        whisperMode: data.settings.whisperMode === true,
        signal: controller.signal,
        onLevel: (lvl) => {
          youFill.style.width = Math.min(100, Math.round(lvl * 100)) + '%';
        },
        onLimit: () => stopMeeting(),
        onError: (err) => {
          toast(err.message);
          cancelMeeting();
        },
      });
      if (useLoopback) {
        const lb = await bridge.startMeetingLoopback();
        if (!lb?.started) {
          session.mode = 'in-person';
          showNote('System audio unavailable (' + (lb?.error || 'permission denied') + '). Continuing mic-only.');
        }
      }
      actionBtn.textContent = 'Stop & summarize';
      actionBtn.disabled = false;
      tickTimer = setInterval(() => {
        if (!active) return;
        const sec = (Date.now() - active.startedAt) / 1000;
        timerEl.textContent = fmtTime(sec);
        if (active.mode === 'call' && sec >= 12 && !active.sawOthers) {
          showNote(
            'No system audio detected yet. If others are speaking, enable System Audio Recording for Voxa Local / Electron in System Settings → Privacy & Security.',
          );
        }
      }, 500);
    } catch (err) {
      toast(err.message);
      cancelMeeting();
    }
  }

  function resetControls() {
    clearInterval(tickTimer);
    tickTimer = null;
    active = null;
    actionBtn.textContent = 'Start meeting notes';
    actionBtn.disabled = false;
    modeSelect.disabled = false;
    cancelBtn.hidden = true;
    timerEl.hidden = true;
    meters.hidden = true;
    youFill.style.width = '0%';
    othersFill.style.width = '0%';
  }

  async function cancelMeeting() {
    if (!active) return;
    const s = active;
    s.controller.abort();
    s.recorder?.cancel();
    if (s.mode === 'call') {
      const lb = await bridge.stopMeetingLoopback().catch(() => null);
      lb?.samples?.fill?.(0);
    }
    resetControls();
    showNote('');
  }

  async function stopMeeting() {
    if (!active) return;
    const s = active;
    clearInterval(tickTimer);
    tickTimer = null;
    actionBtn.disabled = true;
    cancelBtn.hidden = true;
    actionBtn.textContent = 'Transcribing…';
    showNote('Transcribing call locally on device. This may take a moment.');

    let youSamples = new Float32Array(0);
    let othersSamples = new Float32Array(0);
    try {
      youSamples = await s.recorder.stop();
      if (s.mode === 'call') {
        const lb = await bridge.stopMeetingLoopback();
        if (lb?.samples) othersSamples = lb.samples;
      }
      const durationSec = Math.max(1, (Date.now() - s.startedAt) / 1000);
      const opts = {
        ...speechOptions(data, '', false, 'meeting'),
        includeSegments: true,
      };
      let youSegs = [];
      let othersSegs = [];
      if (youSamples.length > 0) {
        try {
          const r = await bridge.transcribe(youSamples, opts);
          youSegs = Array.isArray(r?.segments) ? r.segments : [];
        } catch {
          youSegs = [];
        }
      }
      if (othersSamples.length > 0) {
        actionBtn.textContent = 'Transcribing others…';
        try {
          const r = await bridge.transcribe(othersSamples, opts);
          othersSegs = Array.isArray(r?.segments) ? r.segments : [];
        } catch {
          othersSegs = [];
        }
      }
      const segments = await bridge.mergeMeetingSegments(youSegs, othersSegs);
      actionBtn.textContent = 'Summarizing…';
      const summary = await bridge.summarizeMeeting({
        model: data.settings.writer || '',
        segments,
        durationSeconds: durationSec,
      });
      const now = Date.now();
      const stamp = new Date(now).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const meeting = {
        id: 'm-' + now,
        time: now,
        seconds: durationSec,
        source: s.source,
        mode: s.mode === 'call' ? 'Mic + System audio' : 'Mic only',
        title: `${s.source} · ${stamp}`,
        segments,
        summary,
      };
      data.meetings = [meeting, ...(data.meetings || [])].slice(0, 100);
      await save();
      resetControls();
      showNote(
        summary.mode === 'local'
          ? 'Saved locally using built-in summary rules. Select an Ollama model in Settings for AI summaries.'
          : 'Saved locally with ' + summary.mode + ' structured summary.',
      );
      renderList();
    } catch (err) {
      toast(err.message || 'Meeting transcription failed.');
      resetControls();
      showNote('');
    } finally {
      youSamples.fill(0);
      othersSamples.fill(0);
    }
  }

  actionBtn.onclick = () => (active ? stopMeeting() : startMeeting());
  cancelBtn.onclick = cancelMeeting;

  function renderList() {
    listWrap.replaceChildren();
    const rows = data.meetings || [];
    if (!rows.length) {
      const empty = el('div', 'card lib-empty');
      empty.append(
        el('strong', '', 'No meeting notes yet'),
        el(
          'p',
          '',
          'Join a Google Meet, Zoom, Teams, Webex, or Slack call and click Start meeting notes to capture and summarize locally.',
        ),
      );
      listWrap.append(empty);
      return;
    }

    for (const meeting of rows) {
      const card = el('article', 'card meet-entry');
      const top = el('div', 'row');
      const heading = el('div');
      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'meet-title-input';
      titleInput.value = meeting.title || 'Meeting Notes';
      titleInput.maxLength = 120;
      titleInput.setAttribute('aria-label', 'Meeting title');
      titleInput.onchange = async () => {
        const prev = meeting.title;
        meeting.title = titleInput.value.trim() || 'Meeting Notes';
        if (!(await save())) {
          meeting.title = prev;
          titleInput.value = prev;
        }
      };
      const meta = el(
        'span',
        'lib-sub',
        [
          new Date(meeting.time).toLocaleString(),
          Math.max(1, Math.round((meeting.seconds || 0) / 60)) + ' min',
          meeting.source,
          meeting.mode,
          meeting.summary?.mode || 'local',
        ]
          .filter(Boolean)
          .join(' · '),
      );
      heading.append(titleInput, meta);

      const actions = el('div', 'flex');
      const mkBtn = (label, fn, iconName, cls = 'btn') => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = cls;
        b.innerHTML = icon(iconName);
        b.title = label;
        b.setAttribute('aria-label', label);
        b.onclick = async () => {
          b.disabled = true;
          try {
            await fn();
          } catch (e) {
            toast(e.message);
          } finally {
            b.disabled = false;
          }
        };
        return b;
      };

      actions.append(
        mkBtn(
          'Copy Markdown',
          async () => {
            const md = await bridge.meetingMarkdown(meeting);
            await bridge.copy(md);
            toast('Copied meeting notes as Markdown');
          },
          'copy',
          'icon-btn',
        ),
        mkBtn(
          'Save to Notes',
          async () => {
            const md = await bridge.meetingMarkdown(meeting);
            data.notes.unshift({ time: Date.now(), text: md });
            if (await save()) toast('Saved to Notes');
          },
          'notebook-pen',
          'icon-btn',
        ),
        mkBtn(
          'Export Markdown',
          async () => {
            const md = await bridge.meetingMarkdown(meeting);
            if (await exportFile(md, 'md')) toast('Exported Markdown');
          },
          'download',
          'icon-btn',
        ),
        mkBtn(
          'Regenerate summary',
          async () => {
            meeting.summary = await bridge.summarizeMeeting({
              model: data.settings.writer || '',
              segments: meeting.segments || [],
              durationSeconds: meeting.seconds || 0,
            });
            await save();
            renderList();
            toast('Summary updated');
          },
          'sparkles',
          'icon-btn',
        ),
        mkBtn(
          'Delete meeting',
          async () => {
            if (await confirm('Delete these meeting notes?')) {
              data.meetings = (data.meetings || []).filter((m) => m !== meeting);
              await save();
              renderList();
            }
          },
          'trash-2',
          'icon-btn',
        ),
      );
      top.append(heading, actions);
      card.append(top);

      const sumSection = el('div', 'meet-section');
      sumSection.append(el('h4', '', 'Summary'), el('p', '', meeting.summary?.summary || 'No summary.'));
      card.append(sumSection);

      if (meeting.summary?.decisions?.length) {
        const sec = el('div', 'meet-section');
        sec.append(el('h4', '', 'Decisions Made'));
        const ul = el('ul');
        for (const d of meeting.summary.decisions) ul.append(el('li', '', d));
        sec.append(ul);
        card.append(sec);
      }

      if (meeting.summary?.action_items?.length) {
        const sec = el('div', 'meet-section');
        sec.append(el('h4', '', 'Next Steps & Action Items'));
        const ul = el('ul');
        for (const item of meeting.summary.action_items) {
          const extra = [item.owner, item.due_date, item.source_timestamp].filter(Boolean).join(' · ');
          ul.append(el('li', '', item.task + (extra ? ` (${extra})` : '')));
        }
        sec.append(ul);
        card.append(sec);
      }

      if (meeting.summary?.key_topics?.length) {
        const sec = el('div', 'meet-section');
        sec.append(el('h4', '', 'Key Topics'));
        const tags = el('div', 'meet-tags');
        for (const t of meeting.summary.key_topics) tags.append(el('span', 'meet-tag', t));
        sec.append(tags);
        card.append(sec);
      }

      if (meeting.segments?.length) {
        const details = el('details', 'meet-transcript');
        details.append(el('summary', '', `Transcript (${meeting.segments.length} turns)`));
        const body = el('div', 'meet-turns');
        for (const seg of meeting.segments) {
          const line = el('p', 'meet-turn');
          line.append(
            el('span', 'meet-ts', fmtTs(seg.startMs)),
            el('strong', seg.speaker === 'You' ? 'meet-you' : 'meet-other', seg.speaker + ': '),
            document.createTextNode(seg.text),
          );
          body.append(line);
        }
        details.append(body);
        card.append(details);
      }

      listWrap.append(card);
    }
  }

  renderList();
  pollDetect();
  detectTimer = setInterval(pollDetect, 4000);

  return () => {
    clearInterval(detectTimer);
    clearInterval(tickTimer);
    if (active) cancelMeeting();
  };
}
