const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const format = (n) => n.toLocaleString();
const keyFor = (str) => str.trim().toLowerCase();
const limit = 1024 * 1024;
const pages = {
  dictionary: {
    name: 'term',
    icon: 'book-open',
    info: 'Teach Voxa how to write names, brands and technical terms.',
    first: 'Heard as',
    second: 'Write as',
    sample: ['git hub', 'GitHub'],
  },
  snippets: {
    name: 'snippet',
    icon: 'braces',
    info: 'Expand a spoken phrase into a full message, link or signature.',
    first: 'Say this',
    second: 'Insert this text',
    sample: ['my signature', 'Best wishes,\nAlex'],
  },
  notes: {
    name: 'note',
    icon: 'notebook-pen',
    info: 'Keep drafts here. Open a note in the editor to rewrite it.',
  },
  history: { name: 'dictation', icon: 'history' },
  usage: { name: 'activity', icon: 'chart-no-axes-column' },
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function field(label, hint, value, max, rows = 0) {
  const container = el('label', 'lib-field', label);
  const input = el(rows ? 'textarea' : 'input');
  input.placeholder = hint;
  if (rows) input.rows = rows;
  input.required = true;
  input.autocomplete = 'off';
  input.dir = 'auto';
  input.maxLength = max;
  input.value = value ?? '';
  container.append(input);
  return { container, input };
}

function assertPair(pair, isSnippet) {
  const max = isSnippet ? 16000 : 160;
  if (
    typeof pair?.from !== 'string' ||
    typeof pair.to !== 'string' ||
    !pair.from.trim() ||
    !pair.to.trim() ||
    pair.from.length > 120 ||
    pair.to.length > max ||
    /[\u0000\r\n]/.test(pair.from) ||
    pair.to.includes('\0') ||
    (!isSnippet && /[\r\n]/.test(pair.to))
  ) {
    throw new Error(
      'Use a single spoken phrase up to 120 characters and a replacement up to ' +
        format(max) +
        ' characters.',
    );
  }
  return { from: pair.from.trim(), to: isSnippet ? pair.to : pair.to.trim() };
}

function chart(stats) {
  const section = el('section', 'lib-insights');
  const today = new Date();
  function day(offset) {
    return new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  }
  const dayKey = (d) => d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  const dailyMap = new Map();
  let lifetimeWords = 0;
  let lifetimeSeconds = 0;
  for (const row of stats) {
    const dt = new Date(row.time);
    const key = dayKey(dt);
    dailyMap.set(key, (dailyMap.get(key) || 0) + row.words);
    lifetimeWords += row.words;
    lifetimeSeconds += row.seconds;
  }
  // Calculate daily streak and longest streak from stats timestamps.
  let currentStreak = 0;
  for (let i = 0; i <= 3650; i++) {
    const k = dayKey(day(-i));
    if (dailyMap.get(k) > 0) currentStreak++;
    else if (i > 0) break;
  }
  const activeDates = [...dailyMap.keys()]
    .filter((k) => dailyMap.get(k) > 0)
    .map((k) => {
      const [y, m, d] = k.split('-').map(Number);
      return Date.UTC(y, m - 1, d);
    })
    .sort((a, b) => a - b);
  let longestStreak = 0,
    run = 0;
  for (let i = 0; i < activeDates.length; i++) {
    run = i > 0 && activeDates[i] - activeDates[i - 1] === 86400000 ? run + 1 : 1;
    if (run > longestStreak) longestStreak = run;
  }
  // Estimated time saved vs 40 WPM baseline typing speed.
  const estTypingSeconds = (lifetimeWords / 40) * 60;
  const savedMinutes = Math.max(0, Math.round((estTypingSeconds - lifetimeSeconds) / 60));

  const week = Array.from({ length: 7 }, (_, i) => ({
    start: day(i - 6),
    end: day(i - 5),
    words: 0,
    seconds: 0,
    count: 0,
  }));
  for (const row of stats) {
    const bin = week.find((d) => row.time >= d.start && row.time < d.end);
    if (!bin) continue;
    bin.words += row.words;
    bin.seconds += row.seconds;
    bin.count++;
  }
  const sum = (prop) => week.reduce((n, d) => n + d[prop], 0);
  const words = sum('words');
  const seconds = sum('seconds');
  const metrics = el('div', 'lib-metrics');
  for (const [name, value] of [
    ['Words (7 days)', format(words)],
    ['Dictations', format(sum('count'))],
    ['Speaking time', seconds >= 60 ? Math.round(seconds / 60) + ' min' : Math.round(seconds) + ' sec'],
    ['Words / minute', seconds ? format(Math.round((words * 60) / seconds)) : '—'],
  ]) {
    const metric = el('div', 'card lib-metric');
    metric.append(el('span', '', name), el('strong', '', value));
    metrics.append(metric);
  }
  const lifetime = el('div', 'lib-metrics lib-metrics-sub');
  for (const [name, value] of [
    ['Lifetime words', format(lifetimeWords)],
    ['Est. time saved', savedMinutes >= 60 ? (savedMinutes / 60).toFixed(1) + ' hr' : savedMinutes + ' min'],
    ['Current streak', currentStreak + (currentStreak === 1 ? ' day' : ' days')],
    ['Longest streak', longestStreak + (longestStreak === 1 ? ' day' : ' days')],
  ]) {
    const metric = el('div', 'card lib-metric');
    metric.append(el('span', '', name), el('strong', '', value));
    lifetime.append(metric);
  }
  const plot = el('div', 'card lib-plot');
  plot.append(el('h3', '', 'Daily words'));
  const bars = el('div', 'lib-bars');
  const peak = Math.max(1, ...week.map((d) => d.words));
  for (const d of week) {
    const bar = el('div', 'lib-bar');
    const graphic = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const rect = document.createElementNS(graphic.namespaceURI, 'rect');
    const height = d.words ? Math.max(5, (140 * d.words) / peak) : 2;
    graphic.setAttribute('viewBox', '0 0 36 140');
    graphic.setAttribute('aria-hidden', 'true');
    for (const [attr, value] of Object.entries({ y: 140 - height, width: 36, height, rx: 5 })) {
      rect.setAttribute(attr, value);
    }
    graphic.append(rect);
    const label = d.start.toLocaleDateString(undefined, { weekday: 'short' });
    bar.title = d.start.toLocaleDateString() + ' · ' + format(d.words) + ' words';
    bar.append(el('strong', '', format(d.words)), graphic, el('span', '', label));
    bars.append(bar);
  }
  plot.append(bars);

  // 28-day activity heatmap (local-only word volume bands, no transcript text).
  const heatmapCard = el('div', 'card lib-plot lib-heatmap-card');
  heatmapCard.append(el('h3', '', 'Last 28 days'));
  const grid = el('div', 'lib-heatmap');
  for (let i = 27; i >= 0; i--) {
    const d = day(-i);
    const count = dailyMap.get(dayKey(d)) || 0;
    const cell = el('span', 'lib-heat-cell');
    const level = count === 0 ? 0 : count < 100 ? 1 : count < 300 ? 2 : count < 600 ? 3 : 4;
    cell.dataset.level = String(level);
    cell.title = d.toLocaleDateString() + ' · ' + format(count) + ' words';
    grid.append(cell);
  }
  heatmapCard.append(grid);
  section.append(el('h3', '', 'Last seven days'), metrics, el('h3', '', 'Lifetime insights'), lifetime, plot, heatmapCard);
  return section;
}

export function renderLibrary(page, container, api) {
  const { data, toast, go, exportFile } = api;
  const info = pages[page];
  const pair = page === 'dictionary' || page === 'snippets';
  const snippet = page === 'snippets';
  const prop = page === 'usage' ? 'stats' : page;
  const items = () => data[prop];
  const root = el('section', 'voxa-library');
  container.replaceChildren(root);

  function glyph(name) {
    // Only application-owned static SVGs are parsed as markup.
    const span = el('span', 'lib-icon');
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = api.icon(name);
    return span;
  }
  function button(title, action, icon, kind = '') {
    const b = el('button', kind === 'only' ? 'icon-btn' : 'btn ' + kind);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    if (icon) b.append(glyph(icon));
    if (kind !== 'only') b.append(document.createTextNode(title));
    b.onclick = async () => {
      b.disabled = true;
      try {
        await action();
      } catch (e) {
        toast(e.message || 'Unable to complete that action.');
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  function empty(title, subtext) {
    const box = el('div', 'card lib-empty');
    box.append(glyph(info.icon), el('h3', '', title), el('p', '', subtext));
    return box;
  }
  async function persist(next, message) {
    const previous = items();
    if (pair && (next.length > 1000 || new Blob([JSON.stringify({ [page]: next })]).size > limit)) {
      throw new Error('Keep each collection under 1 MB and 1,000 entries.');
    }
    data[prop] = next;
    let saved = false;
    try {
      saved = await api.save();
    } finally {
      if (!saved && items() === next) data[prop] = previous;
    }
    if (saved) {
      toast(message);
      if (root.parentNode === container) {
        if (page === 'usage') renderLibrary(page, container, api);
        else list();
      }
    }
    return saved;
  }
  async function clear() {
    const collection =
      page === 'usage' ? 'usage statistics' : page === 'dictionary' ? 'dictionary entries' : page;
    if (await api.confirm('Clear all ' + collection + '? This cannot be undone.')) {
      if ((await persist([], 'Cleared.')) && page !== 'usage') formSlot.replaceChildren();
    }
  }
  const top = el('div', 'lib-row');
  const text =
    page === 'history'
      ? {
          off: 'History is off.',
          day: 'Dictations expire after 24 hours.',
          keep: 'Dictations are kept until removed.',
        }[data.settings.history]
      : page === 'usage'
        ? data.settings.stats
          ? 'Local counts only. No audio or transcript is needed.'
          : 'Usage statistics are off.'
        : info.info;
  top.append(el('p', 'lib-sub', text));
  const controls = el('div', 'lib-actions');
  top.append(controls);
  root.append(top);
  if (page === 'history' || page === 'usage') {
    controls.append(button('Settings', () => go('settings'), 'settings'));
  }
  if (page === 'usage') {
    if (items().length) {
      controls.append(button('Clear stats', clear, 'trash-2'));
      root.append(chart(items()));
    } else {
      root.append(
        empty(
          'No activity yet',
          data.settings.stats
            ? 'Dictate a message to start your weekly chart.'
            : 'Enable usage statistics in Settings to see your weekly progress.',
        ),
      );
    }
    return;
  }

  const formSlot = el('div', 'lib-form-slot');
  const search = el('input', 'lib-search');
  search.type = 'search';
  search.placeholder = 'Search ' + page;
  search.setAttribute('aria-label', search.placeholder);
  const rows = el('div', 'lib-rows');
  const toolbar = el('div', 'lib-row lib-toolbar');
  const count = el('span', 'lib-count');
  count.setAttribute('aria-live', 'polite');
  const clearBtn = button('Clear all', clear, 'trash-2', 'lib-clear');
  toolbar.append(search, count, clearBtn);
  root.append(formSlot, toolbar, rows);
  let visible = 30;
  search.oninput = () => {
    visible = 30;
    list();
  };

  function edit(item) {
    const form = el('form', 'card lib-form');
    form.append(el('h3', '', (item ? 'Edit ' : 'New ') + info.name));
    const fields = el('div', 'lib-fields');
    const a = pair
      ? field(info.first, info.sample[0], item?.from, 120)
      : field('Note', 'Start a draft…', item?.text, 150000, 7);
    fields.append(a.container);
    const b =
      pair && field(info.second, info.sample[1], item?.to, snippet ? 16000 : 160, snippet ? 3 : 0);
    if (b) fields.append(b.container);
    const actions = el('div', 'lib-actions');
    const submit = el('button', 'btn primary', item ? 'Save changes' : 'Save ' + info.name);
    submit.type = 'submit';
    const close = () => formSlot.replaceChildren();
    actions.append(button('Cancel', close), submit);
    form.onkeydown = (e) => {
      if (e.key === 'Escape' && !e.isComposing && !submit.disabled) close();
    };
    form.append(fields, actions);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        if (item && !items().includes(item)) throw new Error('This entry was removed.');
        let value;
        if (pair) {
          value = assertPair({ from: a.input.value, to: b.input.value }, snippet);
          if (
            [...data.dictionary, ...data.snippets].some(
              (row) => row !== item && keyFor(row.from) === keyFor(value.from),
            )
          ) {
            throw new Error('That phrase is already in your dictionary or snippets.');
          }
        } else {
          if (!a.input.value.trim()) throw new Error('Write something before saving.');
          value = { time: Date.now(), text: a.input.value };
        }
        search.value = '';
        if (await persist([value, ...items().filter((r) => r !== item)], 'Saved.'))
          formSlot.replaceChildren();
      } catch (e) {
        toast(e.message);
      } finally {
        submit.disabled = false;
      }
    };
    formSlot.replaceChildren(form);
    a.input.focus();
    form.scrollIntoView({ block: 'nearest' });
  }

  async function importPairs(file) {
    if (file.size > limit) throw new Error('Choose a JSON file under 1 MB.');
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      throw new Error('Invalid JSON. Choose an exported Voxa file.');
    }
    const source = Array.isArray(parsed) ? parsed : parsed?.[page];
    if (!Array.isArray(source))
      throw new Error('Expected an array of “from” and “to” pairs for ' + page + '.');
    const known = new Set([...data.dictionary, ...data.snippets].map((r) => keyFor(r.from)));
    const fresh = [];
    for (const item of source) {
      const value = assertPair(item, snippet);
      const key = keyFor(value.from);
      if (!known.has(key)) fresh.push(value);
      known.add(key);
    }
    if (!fresh.length) return toast('No new entries found.');
    const skipped = source.length - fresh.length;
    const message =
      'Add ' +
      fresh.length +
      ' to ' +
      page +
      '?' +
      (skipped ? ' Skipping ' + skipped + ' duplicates.' : '');
    if (await api.confirm(message)) {
      search.value = '';
      await persist([...fresh, ...items()], 'Import complete.');
    }
  }

  if (pair) {
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    file.onchange = async () => {
      const selected = file.files[0];
      file.value = '';
      if (!selected) return;
      try {
        await importPairs(selected);
      } catch (e) {
        toast(e.message);
      }
    };
    controls.append(
      file,
      button('Import', () => file.click(), 'upload'),
    );
  }
  const exportBtn = button(
    'Export',
    async () => {
      const content = pair
        ? JSON.stringify({ [page]: items() })
        : items()
            .map((row) => date.format(row.time) + '\n' + row.text)
            .join('\n\n');
      if (content.length > 2000000) throw new Error('Export is too large. Export entries individually.');
      if (await exportFile(content, pair ? 'json' : 'txt')) toast('Exported.');
    },
    'download',
  );
  controls.append(exportBtn);
  if (page !== 'history') controls.append(button('Add ' + info.name, () => edit(), 'plus', 'primary'));

  function entry(item) {
    const row = el('article', 'card lib-entry');
    const content = el('div', 'lib-body');
    if (pair) {
      content.append(
        el('strong', 'lib-trigger', item.from),
        glyph('arrow-right'),
        el('span', 'lib-replacement', item.to),
      );
      content.classList.add('lib-pair');
    } else {
      const meta = [date.format(item.time)];
      if (page === 'history') meta.push(item.style, Math.round(item.seconds) + ' sec');
      content.append(el('span', 'lib-sub', meta.join('   ·   ')), el('p', 'lib-content', item.text));
    }
    for (const part of content.querySelectorAll('.lib-trigger, .lib-replacement, .lib-content'))
      part.dir = 'auto';
    const actions = el('div', 'lib-actions');
    if (!pair) {
      if (page === 'history' && item.aiEdited && item.rawText) {
        actions.append(
          button('Open raw (Undo AI edit)', () => api.open(item.rawText), 'undo-2', 'only'),
        );
      }
      actions.append(
        button('Open in editor', () => api.open(item.text), 'square-pen', 'only'),
        button('Export entry', () => exportFile(item.text, 'txt'), 'download', 'only'),
      );
    }
    if (page !== 'history')
      actions.append(button('Edit ' + info.name, () => edit(item), 'pencil', 'only'));
    actions.append(
      button(
        'Remove ' + info.name,
        async () => {
          if (await api.confirm('Delete this ' + info.name + '?')) {
            await persist(
              items().filter((row) => row !== item),
              'Deleted.',
            );
          }
        },
        'trash-2',
        'only',
      ),
    );
    row.append(content, actions);
    return row;
  }

  function list() {
    const all = items();
    if (!all.length) search.value = '';
    const query = keyFor(search.value);
    const matches = query
      ? all.filter((item) =>
          (pair ? item.from + ' ' + item.to : item.text).toLowerCase().includes(query),
        )
      : all;
    count.textContent = query
      ? matches.length + ' of ' + all.length
      : format(all.length) + (all.length === 1 ? ' entry' : ' entries');
    search.disabled = exportBtn.disabled = clearBtn.disabled = !all.length;
    // Scope destructive actions to avoid clearing entries outside filtered results.
    clearBtn.hidden = !!query || !all.length;
    rows.replaceChildren();
    if (!all.length) {
      rows.append(
        empty(
          'No ' + info.name + 's yet',
          page === 'history'
            ? data.settings.history === 'off'
              ? 'Choose a retention period in Settings to save future dictations.'
              : 'Completed dictations will appear here.'
            : pair
              ? 'Try “' + info.sample[0] + '” for “' + info.sample[1] + '”.'
              : 'Add a note here or save text from the editor.',
        ),
      );
    } else if (!matches.length) rows.append(empty('No matches', 'Try a different search.'));
    for (const item of matches.slice(0, visible)) rows.append(entry(item));
    if (matches.length > visible)
      rows.append(
        button('Show more', () => {
          visible += 30;
          list();
        }),
      );
  }
  list();
}
