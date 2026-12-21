import { record } from './audio.mjs';
import { speechOptions } from './session.mjs';

// Keep drafts available across view changes without letting an unrelated
// settings save persist a failed meeting write or evict the oldest meeting.
const draftsByData = new WeakMap();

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

  const drafts = draftsByData.get(data) ?? new Set();
  draftsByData.set(data, drafts);
  let disposed = false;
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
  noteEl.setAttribute('role', 'status');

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
    if (disposed || !root.isConnected || active) return;
    try {
      const res = await bridge.detectMeeting();
      if (disposed || active) return;
      loopbackAvailable = !!res?.loopbackAvailable;
      detected = res?.meeting || null;
      if (!loopbackAvailable && captureMode === 'call') {
        captureMode = 'in-person';
        modeSelect.value = 'in-person';
        if (noteEl.hidden)
          showNote('System audio is unavailable on this device. Using the microphone only.');
      }
      if (detected) {
        detectedPill.textContent = detected.name + ' detected';
        detectedPill.hidden = false;
      } else {
        detectedPill.hidden = true;
      }
      syncMeters();
    } catch {
      if (!disposed && !active) detectedPill.hidden = true;
    }
  }

  function current(session) {
    return !disposed && active === session && !session.controller.signal.aborted;
  }

  function setPhase(session, value) {
    session.phase = value;
    api.onMeetingState?.(value, () => cancelMeeting(session), session.id);
  }

  const unsubscribe = bridge.onMeetingLevel(({ id, level, error }) => {
    const session = active;
    if (!session || session.id !== id || session.mode !== 'call' || session.phase === 'processing')
      return;
    if (error) {
      session.systemError = 'System audio was interrupted. Some speech may be missing.';
      showNote(session.systemError);
      return;
    }
    const pct = Math.min(100, Math.round((level || 0) * 100));
    othersFill.style.width = pct + '%';
    if (pct > 3) session.sawOthers = true;
  });

  async function startMeeting() {
    if (disposed || active || !root.isConnected) return;
    if (!ready()) {
      go('home');
      toast('Download a Whisper speech model first.');
      return;
    }

    // Take ownership before the permission prompt. Every asynchronous
    // continuation must still belong to this exact session.
    const useLoopback = captureMode === 'call' && loopbackAvailable;
    const session = {
      id: crypto.randomUUID(),
      controller: new AbortController(),
      mode: useLoopback ? 'call' : 'in-person',
      source: detected?.name || (useLoopback ? 'Call' : 'In-person'),
      loopback: false,
      recorder: null,
    };
    active = session;
    actionBtn.disabled = modeSelect.disabled = true;
    cancelBtn.hidden = false;
    actionBtn.textContent = 'Starting…';
    showNote('Waiting for microphone access…');
    setPhase(session, 'starting');

    try {
      const allowed = await bridge.mic();
      if (!current(session)) return;
      if (!allowed) throw new Error('Allow Microphone access in System Settings.');
      const recorder = await record({
        deviceId: data.settings.deviceId,
        maxSeconds: 20 * 60,
        whisperMode: data.settings.whisperMode === true,
        signal: session.controller.signal,
        onLevel: (lvl) => {
          if (current(session)) youFill.style.width = Math.min(100, Math.round(lvl * 100)) + '%';
        },
        onLimit: () => stopMeeting(session),
        onError: (err) => {
          if (!current(session)) return;
          if (session.phase === 'recording') stopMeeting(session);
          else cancelMeeting(session, err.message);
        },
      });
      if (!current(session)) {
        recorder.cancel();
        return;
      }
      session.recorder = recorder;
      session.startedAt = Date.now();
      timerEl.hidden = meters.hidden = false;
      timerEl.textContent = '00:00';
      syncMeters();
      showNote(
        useLoopback ? 'Microphone on. Starting system audio…' : 'Listening to your microphone locally.',
      );
      if (useLoopback) {
        session.loopback = true;
        const lb = await bridge.startMeetingLoopback(session.id);
        if (!current(session)) {
          // The scoped stop may have arrived before the helper acknowledged startup.
          if (lb?.started) discardSystem(session.id);
          return;
        }
        if (lb?.stopped === false && !lb?.started) {
          toast(stopWarning);
          return cancelMeeting(session, stopWarning);
        }
        if (!lb?.started) {
          session.loopback = false;
          session.mode = 'in-person';
          session.systemError = 'System audio unavailable. Recording microphone only.';
          othersBar.hidden = true;
        }
        showNote(
          session.systemError ||
            'Listening to your mic and system audio locally. Headphones prevent echo.',
        );
      }
      actionBtn.textContent = 'Stop & summarize';
      actionBtn.disabled = false;
      setPhase(session, 'recording');
      tickTimer = setInterval(() => {
        if (!current(session)) return;
        const sec = (Date.now() - session.startedAt) / 1000;
        timerEl.textContent = fmtTime(sec);
        if (session.mode === 'call' && sec >= 12 && !session.sawOthers && !session.systemError) {
          showNote(
            'No system audio detected yet. If others are speaking, enable System Audio Recording for Voxa Local / Electron in System Settings → Privacy & Security.',
          );
        }
      }, 500);
    } catch (err) {
      if (current(session)) cancelMeeting(session, err.message || 'Could not start recording.');
    }
  }

  function resetControls(session, message) {
    if (active !== session) return;
    clearInterval(tickTimer);
    tickTimer = null;
    active = null;
    actionBtn.textContent = 'Start meeting notes';
    actionBtn.disabled = modeSelect.disabled = false;
    cancelBtn.hidden = timerEl.hidden = meters.hidden = true;
    youFill.style.width = othersFill.style.width = '0%';
    showNote(message);
    setPhase(session, 'idle');
  }

  const stopWarning = 'Could not confirm system audio stopped. Quit Voxa before continuing.';
  async function discardSystem(id) {
    try {
      const result = await bridge.stopMeetingLoopback(id);
      result?.samples?.fill(0);
      if (result?.stopped === false) toast(stopWarning);
    } catch {
      toast(stopWarning);
    }
  }

  function cancelMeeting(session, message = '') {
    if (!session || active !== session) return;
    if (session.loopback) discardSystem(session.id);
    session.controller.abort();
    session.recorder?.cancel();
    if (session.phase === 'processing') bridge.abort().catch(() => {});
    resetControls(session, message);
  }

  async function persistMeeting(meeting) {
    const before = data.meetings;
    const next = [meeting, ...before].slice(0, 100);
    data.meetings = next;
    let saved = false;
    try {
      saved = await save();
    } catch (err) {
      toast(err.message);
    }
    if (saved) drafts.delete(meeting);
    else {
      if (data.meetings === next) data.meetings = before;
      drafts.add(meeting);
    }
    return saved;
  }

  const unsaved = 'Not saved. Retry saving or export these notes before quitting Voxa.';
  const savedNotice = () =>
    api.system?.secure === false ? 'Available only until you quit Voxa.' : 'Saved locally.';

  async function stopMeeting(session) {
    if (!current(session) || session.phase === 'processing') return;
    if (session.phase !== 'recording') return cancelMeeting(session, 'Recording stopped during setup.');
    clearInterval(tickTimer);
    tickTimer = null;
    actionBtn.disabled = true;
    actionBtn.textContent = 'Transcribing…';
    showNote('Transcribing locally on this device.');
    setPhase(session, 'processing');
    const durationSec = Math.max(1, (Date.now() - session.startedAt) / 1000);
    const warnings = new Set();
    if (session.systemError) warnings.add(session.systemError);

    // Stop independently. A silent mic rejects during drain and must never
    // leave the system helper recording or discard the remote participant.
    const stopSystem = async () => {
      if (!session.loopback) return;
      session.loopback = false;
      const result = await bridge.stopMeetingLoopback(session.id);
      if (result?.stopped === false) {
        toast(stopWarning);
        warnings.add(stopWarning);
      } else if (result?.error)
        warnings.add('System audio was interrupted. Some speech may be missing.');
      return result?.samples;
    };
    const stopMic = async () => session.recorder.stop();
    const [mic, system] = await Promise.allSettled([stopMic(), stopSystem()]);
    const you = mic.value;
    const others = system.value;
    try {
      if (!current(session)) return;
      if (mic.status === 'rejected') {
        const error = mic.reason?.message;
        warnings.add(
          error?.startsWith('No sound detected')
            ? 'No sound was detected from the microphone.'
            : 'Microphone audio unavailable. ' + (error || ''),
        );
      }
      if (system.status === 'rejected') {
        warnings.add(stopWarning);
        toast(stopWarning);
      }
      const opts = { ...speechOptions(data, '', false, 'meeting'), includeSegments: true };
      async function transcribe(samples, source) {
        if (!samples?.length || !current(session)) return [];
        try {
          const result = await bridge.transcribe(samples, opts);
          if (!Array.isArray(result?.segments)) throw new Error();
          return result.segments;
        } catch {
          warnings.add('Could not transcribe ' + source + '.');
          return [];
        }
      }
      // The local speech worker accepts one request at a time.
      const local = await transcribe(you, 'microphone audio');
      const remote = await transcribe(others, 'system audio');
      if (!current(session)) return;
      const segments = await bridge.mergeMeetingSegments(local, remote);
      if (!current(session)) return;
      if (!segments.length) {
        resetControls(
          session,
          [...warnings].join(' ') || 'No speech was detected during this recording.',
        );
        return;
      }
      actionBtn.textContent = 'Summarizing…';
      let summary = null;
      try {
        summary = await bridge.summarizeMeeting({
          model: data.settings.writer || '',
          segments,
          durationSeconds: durationSec,
        });
      } catch {
        warnings.add('Summary unavailable. You can regenerate it from the transcript.');
      }
      if (!current(session)) return;
      const now = Date.now();
      const stamp = new Date(now).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const meeting = {
        id: 'm-' + now,
        time: now,
        seconds: durationSec,
        source: session.source,
        mode: session.mode === 'call' ? 'Mic + System audio' : 'Mic only',
        title: `${session.source} · ${stamp}`,
        segments,
        summary,
        warning: [...warnings].join(' '),
      };
      cancelBtn.hidden = true;
      const saved = await persistMeeting(meeting);
      if (!current(session)) return;
      resetControls(
        session,
        [meeting.warning, saved ? savedNotice() : unsaved].filter(Boolean).join(' '),
      );
      renderList();
    } catch (err) {
      if (current(session)) resetControls(session, err.message || 'Meeting transcription failed.');
    } finally {
      you?.fill(0);
      others?.fill(0);
    }
  }

  actionBtn.onclick = () => {
    if (!actionBtn.disabled) return active ? stopMeeting(active) : startMeeting();
  };
  cancelBtn.onclick = () => cancelMeeting(active);

  function renderList() {
    listWrap.replaceChildren();
    const rows = [...drafts, ...data.meetings];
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
        if (!drafts.has(meeting) && !(await save())) {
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
            const note = { time: Date.now(), text: md };
            data.notes.unshift(note);
            if (await save()) toast('Saved to Notes');
            else data.notes = data.notes.filter((item) => item !== note);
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
            const prior = meeting.summary;
            meeting.summary = await bridge.summarizeMeeting({
              model: data.settings.writer || '',
              segments: meeting.segments || [],
              durationSeconds: meeting.seconds || 0,
            });
            if (!drafts.has(meeting) && !(await save())) {
              meeting.summary = prior;
              return;
            }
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
              if (!drafts.delete(meeting)) {
                const before = data.meetings;
                data.meetings = before.filter((m) => m !== meeting);
                if (!(await save())) data.meetings = before;
              }
              renderList();
            }
          },
          'trash-2',
          'icon-btn',
        ),
      );
      top.append(heading, actions);
      card.append(top);
      if (drafts.has(meeting)) {
        const retry = el('button', 'btn', 'Retry save');
        retry.type = 'button';
        retry.onclick = async () => {
          if (retry.disabled || !drafts.has(meeting)) return;
          retry.disabled = true;
          const saved = await persistMeeting(meeting);
          if (!disposed) {
            if (!active) showNote(saved ? savedNotice() : unsaved);
            renderList();
          }
        };
        card.append(el('p', 'meet-note', unsaved), retry);
      }
      if (meeting.warning) card.append(el('p', 'meet-note', meeting.warning));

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
    if (disposed) return;
    disposed = true;
    clearInterval(detectTimer);
    clearInterval(tickTimer);
    cancelMeeting(active);
    unsubscribe?.();
  };
}
