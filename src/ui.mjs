import { icon } from './icons.mjs';

export const $ = (id) => document.getElementById(id);
export const labels = {
  home: ['Dictation', 'audio-lines'],
  meetings: ['Meetings', 'mic'],
  history: ['History', 'history'],
  notes: ['Notes', 'notebook-pen'],
  dictionary: ['Dictionary', 'book-open'],
  snippets: ['Snippets', 'braces'],
  usage: ['Usage', 'chart-no-axes-column'],
  settings: ['Settings', 'settings'],
};

export function menu() {
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  for (const [page, [label, svg]] of Object.entries(labels)) {
    if (page === 'settings') continue;
    if (page === 'dictionary') {
      const h = document.createElement('span');
      h.className = 'nav-label';
      h.textContent = 'Personalize';
      $('nav').append(h);
    }
    const b = document.createElement('button');
    b.dataset.page = page;
    b.innerHTML = icon(svg);
    b.append(label);
    $('nav').append(b);
  }
}
export function options(select, entries, selected) {
  select.replaceChildren(
    ...entries.map(([value, label]) => new Option(label, value, false, selected === value)),
  );
}
let toastTimer;
export function toast(message) {
  clearTimeout(toastTimer);
  const node = $('toast');
  node.hidden = false;
  node.textContent = message;
  toastTimer = setTimeout(() => (node.hidden = true), 4600);
}
export function explain(error) {
  return String(error?.message || error).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );
}

// Build each form from static controls and insert user data as text or values only.
export function dialog(title, content, action = 'Done', cancel = 'Cancel') {
  const node = $('modal');
  if (node.open) return Promise.resolve(false);
  node.innerHTML =
    '<form method="dialog"><div class="row"><h2 id="modal-title"></h2><button type="button" class="icon-btn" aria-label="Close">' +
    icon('x') +
    '</button></div><div class="body"></div><div class="actions"></div></form>';
  $('modal-title').textContent = title;
  node.querySelector('.icon-btn').onclick = () => node.close('no');
  node.querySelector('.body').append(...content);
  for (const [name, value] of [
    [cancel, 'no'],
    [action, 'yes'],
  ]) {
    if (!name) continue;
    const button = document.createElement('button');
    button.value = value;
    button.className = value === 'yes' ? 'btn primary' : 'btn';
    button.textContent = name;
    node.querySelector('.actions').append(button);
  }
  node.returnValue = 'no';
  node.showModal();
  return new Promise((resolve) => {
    node.onclose = () => resolve(node.returnValue === 'yes');
  });
}
export function para(text) {
  const el = document.createElement('p');
  el.textContent = text;
  return el;
}
export function ask(message) {
  return dialog('Confirm change', [para(message)], 'Continue');
}
let cueContext;
window.addEventListener?.('beforeunload', () => {
  cueContext?.close().catch(() => {});
  cueContext = undefined;
});
export function playCue(kind) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    cueContext ??= new AudioCtx();
    if (cueContext.state === 'suspended') cueContext.resume().catch(() => {});
    const now = cueContext.currentTime;
    const osc = cueContext.createOscillator();
    const gain = cueContext.createGain();
    osc.type = 'sine';
    if (kind === 'start') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(680, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    } else if (kind === 'stop') {
      osc.frequency.setValueAtTime(600, now);
      osc.frequency.exponentialRampToValueAtTime(450, now + 0.075);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.045, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    } else if (kind === 'done') {
      osc.frequency.setValueAtTime(780, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.035, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    } else {
      osc.frequency.setValueAtTime(320, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.045, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    }
    osc.connect(gain);
    gain.connect(cueContext.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  } catch {
    // Audio feedback is optional.
  }
}
export function field(label, type, value = '', limit = 4000) {
  const group = document.createElement('label'),
    input = document.createElement(type);
  group.textContent = label;
  if (type !== 'select') {
    input.value = value;
    input.maxLength = limit;
  }
  group.append(input);
  return { group, input };
}
export function wave(canvas) {
  const g = canvas.getContext('2d');
  const levels = Array(65).fill(0);
  let strength = 0;
  function paint() {
    const { width: w, height: h } = canvas.getBoundingClientRect();
    if (w === 0) return;
    const scale = devicePixelRatio;
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
    }
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, w, h);
    const bars = Math.floor((w * 0.47 - 55) / 6.2);
    for (let i = 0; i < bars; i++) {
      const t = i / bars;
      const d = 66 + 6.2 * i;
      const envelope = Math.pow(1 - t, 0.86);
      const base = 2 + envelope * (8 + 38 * Math.cos(6.2 * t + 0.1) ** 4 + 52 * Math.sin(8 * t) ** 8);
      const k = levels[i] || 0;
      const height = Math.min(h * 0.92, base * (0.68 + 0.29 * Math.sin(i * 2.4)) + k * 97 * envelope);
      for (const direction of [-1, 1]) {
        const x = w / 2 + direction * d;
        g.fillStyle =
          'rgba(137,245,207,' + (0.15 + 0.64 * envelope + 0.14 * Math.min(1, strength)) + ')';
        g.beginPath();
        g.roundRect(x - 1.5, h / 2 - height / 2, 3, Math.max(3, height), 2);
        g.fill();
      }
    }
  }
  new ResizeObserver(paint).observe(canvas);
  return (value) => {
    strength = value ?? 0;
    if (value == null) levels.fill(0);
    else {
      levels.pop();
      levels.unshift(Math.sqrt(value));
    }
    paint();
  };
}
