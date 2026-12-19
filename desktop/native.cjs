// Main process only. Fixed, narrow protocol over private pipes. No keyboard
// stream, shell, command-line text, log files, or clipboard polling.
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { createInterface } = require('node:readline');

const TOKEN = /^[0-9a-f]{32}$/;
const MAX_BYTES = 256 * 1024;
const UNAVAILABLE = 'Windows shortcut unavailable. Pick another talk key or use the record button.';
const decode = (value) => Buffer.from(value, 'base64').toString('utf8');

function createNative({ onEvent, platform = process.platform, launch = spawn }) {
  let session;
  let counter = 0;
  let recording = false;

  function close(s, failed) {
    if (!s || s !== session) return;
    session = undefined;
    clearTimeout(s.startup);
    s.ready(false);
    for (const entry of s.pending.values()) entry.finish('');
    s.child.stdin.end();
    // Allow clipboard restoration before terminating a stuck helper.
    if (s.child.exitCode == null) {
      const timeout = setTimeout(() => s.child.kill(), 2500);
      timeout.unref();
      s.child.once('exit', () => clearTimeout(timeout));
    }
    if (failed) onEvent('unavailable', UNAVAILABLE);
  }

  function start(key = 'F8') {
    close(session, false);
    const volume = key === 'VolumeUp' || key === 'VolumeDown';
    if (
      platform !== 'win32' ||
      typeof key !== 'string' ||
      (!volume && !/^F(?:[6-9]|1[01])$/.test(key))
    ) {
      onEvent('unavailable', UNAVAILABLE);
      return Promise.resolve(false);
    }
    const file = __dirname.includes('app.asar')
      ? join(process.resourcesPath, 'desktop', 'windows', 'VoxaBridge.exe')
      : join(__dirname, 'windows', 'VoxaBridge.exe');
    let child;
    try {
      child = launch(file, [key], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        shell: false,
      });
    } catch {
      onEvent('unavailable', UNAVAILABLE);
      return Promise.resolve(false);
    }
    return new Promise((ready) => {
      const s = (session = { child, ready, active: false, pending: new Map() });
      const fail = () => close(s, true);
      child.once('error', fail);
      child.once('exit', fail);
      child.stdin.on('error', fail);
      child.stdout.on('error', fail);
      s.startup = setTimeout(fail, 7000);
      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      // readline re-emits pipe errors. A broken pipe must not crash Electron
      // while the app has an unsaved note or a recording in progress.
      lines.on('error', fail);
      lines.on('close', fail);
      lines.on('line', (line) => {
        if (session !== s) return;
        if (line === 'ready' && !s.active) {
          clearTimeout(s.startup);
          s.active = true;
          if (recording) setRecording(true);
          ready(true);
        } else if (line === 'failed') {
          fail();
        } else if (
          s.active &&
          ((volume ? line === 'hold-down' || line === 'hold-up' : line === 'down' || line === 'up') ||
            (line === 'cancel' && recording))
        ) {
          onEvent(line);
        } else {
          const split = line.indexOf('\t');
          if (split > 0) s.pending.get(line.slice(0, split))?.finish(line.slice(split + 1));
        }
      });
    });
  }

  function setRecording(active) {
    recording = active === true;
    if (session?.active) session.child.stdin.write(recording ? 'listen\n' : 'idle\n');
  }

  function request(command, id = '', text = '') {
    const s = session;
    if (!s?.active || s.pending.size >= 8) return Promise.resolve('');
    return new Promise((resolve) => {
      const seq = String(++counter);
      function finish(result) {
        clearTimeout(timeout);
        s.pending.delete(seq);
        resolve(result);
      }
      const timeout = setTimeout(() => finish(''), 4000);
      s.pending.set(seq, { finish });
      const body = Buffer.from(text, 'utf8').toString('base64');
      s.child.stdin.write([seq, command, Date.now() + 3000, id, body].join('\t') + '\n');
    });
  }

  return {
    start,
    stop() {
      recording = false;
      close(session, false);
    },
    setRecording,
    async target() {
      const [id, name] = (await request('target')).split('\t');
      if (!TOKEN.test(id) || !name) return { id: '', app: '' };
      return { id, app: decode(name) };
    },
    async paste(id, text, allowClipboard = false) {
      if (
        typeof id !== 'string' ||
        !TOKEN.test(id) ||
        typeof text !== 'string' ||
        !text ||
        text.includes('\0') ||
        (allowClipboard !== true && (text.length > 1024 || /[\p{Cc}\u2028\u2029]/u.test(text))) ||
        Buffer.byteLength(text) > MAX_BYTES
      )
        return false;
      return (await request(allowClipboard === true ? 'paste' : 'type', id, text)) === 'ok';
    },
    async selection(id) {
      if (typeof id !== 'string' || !TOKEN.test(id)) return '';
      return decode(await request('selection', id));
    },
  };
}

module.exports = { createNative };
