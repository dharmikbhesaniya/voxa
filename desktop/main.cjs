'use strict';
const {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session,
  systemPreferences,
  Tray,
  clipboard,
} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createVault } = require('./vault.cjs');
const { createRewriter } = require('./rewrite.cjs');
const { createNative } = require('./native.cjs');
const { createMacDictation } = require('./mac-dictation.cjs');
const { createMacRepeat } = require('./mac-repeat.cjs');
const { pasteMacWithRestore, cancelMacPaste } = require('./mac-paste.cjs');
const { createSpeech } = require('./speech.cjs');
const { createLogin } = require('./login.cjs');
const {
  createLoopbackRecorder,
  mergeSegments,
  summarizeMeeting,
  meetingToMarkdown,
} = require('./meeting.cjs');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      codeCache: true,
    },
  },
]);
const home = 'app://voxa/index.html';
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const login = createLogin(app);
const pauses = new Set();
const mime = {
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  png: 'image/png',
};
let win,
  badge,
  tray,
  speech,
  native,
  macDictation,
  writer,
  vault,
  loopback,
  quitting = false,
  loaded = false,
  reopen = false,
  busy = false,
  indicatorState = '';
let connected = false,
  commandKey = '',
  allowSelection = false,
  commandDeadline = 0,
  pasteEnabled = false,
  clipboardFallback = false,
  macPasteMode = 'smart',
  macRestoreClipboard = true,
  macPasteDelay = 350,
  macInsertEnabled = false,
  meetingId = null,
  badgeTimer = null;
const send = (topic, value) => {
  if (win && !win.isDestroyed()) win.webContents.send(topic, value);
};
function show() {
  if (quitting || pauses.size) return;
  if (win?.isMinimized()) win.restore();
  win?.show();
  win?.focus();
}
function harden(w) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.on('will-attach-webview', (e) => e.preventDefault());
}
function trusted(contents) {
  return contents && contents === win?.webContents && contents.getURL() === home;
}
function serve() {
  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    if (u.host !== 'voxa' || !/^\/[a-z][a-z0-9-]*\.(html|css|mjs|js|png)$/.test(u.pathname))
      return new Response(null, { status: 404 });
    try {
      const data = await fs.readFile(path.join(__dirname, '../src', u.pathname.slice(1)));
      return new Response(data, {
        headers: {
          'Content-Type': mime[u.pathname.split('.').pop()],
          'Content-Security-Policy':
            "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; worker-src 'self'; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  const ses = session.defaultSession;
  ses.setPermissionCheckHandler(
    (contents, permission, origin, details) =>
      trusted(contents) && permission === 'media' && details.mediaType !== 'video',
  );
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(!!trusted(contents) && permission === 'media' && !details.mediaTypes?.includes('video'));
  });
}
function flashInsertedBadge(state = 'inserted') {
  if (!badge || !win || win.isFocused() || busy) return;
  clearTimeout(badgeTimer);
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  badge.setPosition(Math.round(d.x + (d.width - 200) / 2), d.y + d.height - 94);
  badge.webContents.send('badge', state);
  badge.showInactive();
  badgeTimer = setTimeout(() => {
    badgeTimer = null;
    if (!busy) badge.hide();
  }, 950);
}
function indicator(state) {
  clearTimeout(badgeTimer);
  badgeTimer = null;
  if (!state) macDictation?.finish();
  indicatorState = state;
  const capture = state === 'listening' || state === 'locked';
  busy = !!state;
  native.setRecording(busy);
  if (!windows) {
    if (!busy) globalShortcut.unregister('Escape');
    else if (!globalShortcut.isRegistered('Escape'))
      globalShortcut.register('Escape', () => gesture('cancel'));
  }
  if (!busy || win.isFocused()) {
    badge.hide();
  } else {
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    badge.setPosition(Math.round(d.x + (d.width - 200) / 2), d.y + d.height - 94);
    badge.webContents.send('badge', state);
    badge.showInactive();
  }
  tray.setToolTip(capture ? 'Voxa is listening' : busy ? 'Voxa is working' : 'Voxa Local');
}
// Forced stops discard samples even if the UI has already disappeared.
function discardMeeting() {
  meetingId = null;
  const warn = () => send('error-message', 'Could not confirm system audio stopped. Quit Voxa.');
  loopback?.stop().then((result) => {
    if (result.stopped === false) warn();
  }, warn);
}
function gesture(type, message) {
  if ((quitting || pauses.size) && type !== 'cancel') return;
  if (type === 'cancel' && meetingId) discardMeeting();
  if (type === 'unavailable') {
    connected = false;
    send('error-message', message);
    if (busy) send('shortcut', 'cancel');
    return;
  }
  send('shortcut', type);
}
function syncMacPasteSettings(settings) {
  macPasteMode = ['smart', 'paste', 'direct'].includes(settings?.macPasteMode)
    ? settings.macPasteMode
    : 'smart';
  macRestoreClipboard = settings?.macRestoreClipboard !== false;
  const delay = Number(settings?.macPasteDelay);
  macPasteDelay = [250, 350, 500, 1000].includes(delay) ? delay : 350;
}
function updateMacDictation(settings) {
  syncMacPasteSettings(settings);
  if (!macDictation) return undefined;
  const key = settings?.macKey || 'Fn';
  const insert = settings?.macFn === true;
  const handsFree = settings?.macHandsFree !== false;
  const custom = settings?.macCustomShortcut || null;
  const active = key !== 'Off' && (key !== 'Custom' || !!custom);
  const status = macDictation.enable(active, active ? key : 'Fn', { insert, handsFree, custom });
  macInsertEnabled = active && insert && status !== 'off' && status !== 'error';
  macRepeat.configure(macInsertEnabled && status === 'ready');
  return status;
}
function bind(key, command) {
  commandDeadline = 0;
  if (mac) {
    commandKey = '';
    allowSelection = false;
    connected = false;
    return { connected, commandKey };
  }
  const fn = typeof key === 'string' && /^F(?:[6-9]|1[01])$/.test(key);
  const volume = windows && ['VolumeUp', 'VolumeDown'].includes(key);
  if (!fn && !volume && key !== 'Off') throw new Error('Choose an available talk key.');
  globalShortcut.unregisterAll();

  commandKey = '';
  allowSelection = windows && fn && command === true;
  if (key === 'Off') {
    native.stop();
    connected = false;
    return { connected, commandKey };
  }
  const go = async () => {
    connected = windows
      ? await native.start(key)
      : globalShortcut.register(key, () => gesture('toggle'));
    if (connected && allowSelection) {
      const chord = 'CommandOrControl+Shift+' + key;
      if (
        globalShortcut.register(chord, () => {
          if (!busy) {
            commandDeadline = Date.now() + 5000;
            gesture('command');
          }
        })
      )
        commandKey = chord;
    }
    return { connected, commandKey };
  };
  return go();
}
function canInsert() {
  return macInsertEnabled && !quitting && pauses.size === 0;
}
function pasteWithPolicy(text, post, options = {}) {
  const mode = macPasteMode;
  return pasteMacWithRestore(macDictation, text, post, {
    ...options,
    restore: macRestoreClipboard,
    delay: macPasteDelay,
    mayPaste: () => canInsert() && mode !== 'direct' && mode === macPasteMode,
  });
}
const macRepeat = createMacRepeat({
  shortcuts: globalShortcut,
  blocked: () => !canInsert() || busy || !macDictation,
  insert: (text) =>
    macDictation.insertLast(text, (_target, post) => pasteWithPolicy(text, post), {
      pasteMode: macPasteMode,
    }),
  inserted: () => flashInsertedBadge('inserted'),
});
function routes() {
  const handle = (topic, fn) =>
    ipcMain.handle(topic, async (e, ...args) => {
      if (!trusted(e.sender) || e.senderFrame !== win.webContents.mainFrame)
        throw new Error('Invalid window');
      return fn(...args);
    });
  handle('init', async () => {
    let data = {},
      warning = '';
    try {
      data = vault.read();
    } catch (e) {
      warning = e.message;
    }
    pasteEnabled = data.settings?.paste === true;
    clipboardFallback = data.settings?.clipboardFallback === true;
    const key = data.settings?.key || 'F8';
    const status = await bind(key, data.settings?.selection);
    const macStatus = updateMacDictation(data.settings);
    return {
      platform: process.platform,
      secure: vault.secure,
      data,
      warning,
      ...status,
      macStatus,
      login: login.read(),
    };
  });
  handle('save', (data) => {
    vault.write(data);
    pasteEnabled = data.settings?.paste === true;
    clipboardFallback = data.settings?.clipboardFallback === true;
    updateMacDictation(data.settings);
  });
  handle('login', (enabled) => {
    if (enabled === undefined) return login.read();
    if (!win.isFocused()) throw new Error('Open Voxa to change your login settings.');
    return login.set(enabled);
  });
  handle('reset', async () => {
    const r = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Cancel', 'Erase local data'],
      defaultId: 0,
      cancelId: 0,
      message: 'Erase notes, history, vocabulary and settings?',
      detail: 'This cannot be undone. Downloaded speech models will stay on this computer.',
    });
    if (r.response === 1) {
      const current = login.read();
      if (current.enabled || current.pending) login.set(false);
      macDictation?.enable(false);
      macInsertEnabled = false;
      macRepeat.configure(false);
      vault.clear();
      return true;
    }
    return false;
  });
  handle('bind', bind);
  handle('load', (model, download) => speech.load(model, download === true));
  handle('transcribe', (samples, options) => speech.transcribe(samples, options));
  handle('models', () => writer.models());
  handle('rewrite', (params) => writer.run(params));
  handle('abort', () => {
    macDictation?.finish();
    speech.cancel();
    writer.cancel();
  });
  handle('indicate', (state, id) => {
    if (!['', 'starting', 'listening', 'working', 'locked'].includes(state)) return;
    if (id !== undefined) {
      if (typeof id !== 'string' || !id || id.length > 64) return;
      if (state === 'starting') {
        if (busy || quitting || pauses.size || !win.isVisible()) {
          send('shortcut', 'cancel');
          return;
        }
        meetingId = id;
      } else if (state && id !== meetingId) return;
      if (!state) {
        if (meetingId && id !== meetingId) return;
        // Recover if the renderer could not complete its scoped stop.
        if (meetingId) discardMeeting();
      }
    }
    if (!state) commandDeadline = 0;
    indicator(state);
  });
  handle('show', () => {
    show();
  });
  handle('target', () =>
    windows && !pauses.size && !win.isFocused() ? native.target() : { id: '', app: '' },
  );
  handle(
    'paste',
    (id, text) =>
      windows &&
      !pauses.size &&
      !win.isFocused() &&
      pasteEnabled &&
      native.paste(id, text, clipboardFallback),
  );
  handle('setupMac', async () => {
    if (!mac || !win.isFocused()) return;
    if (await systemPreferences.askForMediaAccess('microphone'))
      systemPreferences.isTrustedAccessibilityClient(true);
  });
  handle('ignoreMac', () => macDictation?.finish());
  handle('insertMac', async (id, text, options = {}) => {
    if (!macDictation || !canInsert()) return false;
    const pressEnter = options?.pressEnter === true;
    const ok = await macDictation.insertWithFallback(
      id,
      text,
      (_target, post, sendEnter) => pasteWithPolicy(text, post, { pressEnter, sendEnter }),
      { pasteMode: macPasteMode, pressEnter },
    );
    if (ok) flashInsertedBadge(pressEnter ? 'sent' : 'inserted');
    return ok;
  });
  handle('setLastTranscript', (text) => {
    if (canInsert()) macRepeat.remember(text);
  });
  handle('pasteLast', macRepeat.repeat);
  handle('detectMeeting', () => ({
    meeting: mac && macDictation ? macDictation.detectMeeting() : null,
    loopbackAvailable: !!loopback?.available(),
  }));
  handle('startMeetingLoopback', (id) => {
    if (!mac || !id || id !== meetingId || indicatorState !== 'starting' || quitting || pauses.size)
      return { started: false, error: 'Meeting cancelled.' };
    return loopback.start(id);
  });
  handle('stopMeetingLoopback', (id) => {
    if (!id || id !== meetingId) return { stopped: true, ready: false };
    return loopback.stop(id);
  });
  handle('mergeMeetingSegments', (youSegs, othersSegs) => mergeSegments(youSegs, othersSegs));
  handle('summarizeMeeting', (params = {}) =>
    summarizeMeeting({
      model: typeof params.model === 'string' ? params.model : '',
      segments: Array.isArray(params.segments) ? params.segments : [],
      durationSeconds: Number(params.durationSeconds) || 0,
      writer,
    }),
  );
  handle('meetingMarkdown', (meeting) => meetingToMarkdown(meeting || {}));
  handle('pauseMac', (paused) => {
    if (mac) macDictation?.pause(paused === true);
  });
  handle('readMacModifiers', () =>
    mac && macDictation
      ? macDictation.modifiers()
      : { fn: false, ctrl: false, option: false, shift: false, cmd: false },
  );
  handle('selection', (id) => {
    const granted = !pauses.size && allowSelection && Date.now() < commandDeadline;
    commandDeadline = 0;
    return granted ? native.selection(id) : '';
  });
  handle('copy', (text) => {
    if (typeof text !== 'string' || text.length > 200000)
      throw new Error('Select a shorter passage to copy.');
    clipboard.writeText(text);
  });
  handle(
    'mic',
    async () =>
      process.platform !== 'darwin' || (await systemPreferences.askForMediaAccess('microphone')),
  );
  // Export is initiated by the user and the renderer never chooses a file path.
  handle('export', async (text, kind) => {
    if (typeof text !== 'string' || text.length > 2000000 || !['txt', 'json', 'md'].includes(kind))
      return false;
    const r = await dialog.showSaveDialog(win, {
      defaultPath: 'Voxa.' + kind,
      filters: [{ name: 'Export', extensions: [kind] }],
    });
    if (r.canceled || !r.filePath) return false;
    await fs.writeFile(r.filePath, text, { mode: 0o600 });
    return true;
  });
}

async function boot() {
  const background = login.automatic();
  const dir = app.getPath('userData');
  vault = createVault(dir, safeStorage);
  writer = createRewriter();
  speech = createSpeech(path.join(dir, 'models'), (p) => send('progress', p));
  native = createNative({ onEvent: gesture });
  loopback = createLoopbackRecorder({
    onLevel: (level, id) => send('meeting-level', { level, id }),
    onError: (error, id) => send('meeting-level', { error, id }),
  });
  serve();
  routes();
  const icon = nativeImage.createFromPath(path.join(__dirname, '../src/mark.png'));
  const prefs = {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    spellcheck: false,
    backgroundThrottling: false,
    preload: path.join(__dirname, 'preload.cjs'),
  };
  win = new BrowserWindow({
    width: 1160,
    height: 810,
    minWidth: 840,
    minHeight: 630,
    show: false,
    icon,
    title: 'Voxa Local',
    backgroundColor: '#f9faf9',
    autoHideMenuBar: true,
    webPreferences: prefs,
  });
  badge = new BrowserWindow({
    ...(mac ? { type: 'panel' } : {}),
    width: 200,
    height: 50,
    frame: false,
    transparent: true,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: prefs,
  });
  harden(win);
  harden(badge);
  badge.setIgnoreMouseEvents(true);
  if (mac) {
    badge.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    macDictation = createMacDictation({
      permission: (needsAccessibility) => {
        if (systemPreferences.getMediaAccessStatus('microphone') !== 'granted') return 'microphone';
        if (needsAccessibility && !systemPreferences.isTrustedAccessibilityClient(false))
          return 'accessibility';
        return 'ready';
      },
      blocked: () => busy || quitting || pauses.size > 0,
      shortcut: gesture,
      statusChanged: (status) => {
        macRepeat.configure(macInsertEnabled && status === 'ready');
        send('mac-status', status);
      },
    });
  }
  if (mac || windows) {
    for (const [begin, end] of [
      ['suspend', 'resume'],
      ['lock-screen', 'unlock-screen'],
      ['user-did-resign-active', 'user-did-become-active'],
    ]) {
      powerMonitor.on(begin, () => {
        pauses.add(begin);
        commandDeadline = 0;
        macDictation?.pause(true);
        macRepeat.remember('');
        gesture('cancel');
      });
      powerMonitor.on(end, () => {
        pauses.delete(begin);
        if (!pauses.size) macDictation?.pause(false);
      });
    }
  }
  await badge.loadURL('app://voxa/badge.html');
  tray = new Tray(icon.resize({ width: 20, height: 20 }));
  tray.setToolTip('Voxa Local');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Voxa', click: show },
      { label: 'Start or stop recording', click: () => gesture('toggle') },
      ...(mac
        ? [
            {
              label: 'Paste last transcript (Ctrl+Cmd+V)',
              click: macRepeat.repeat,
            },
          ]
        : []),
      { label: 'Cancel', click: () => gesture('cancel') },
      { type: 'separator' },
      { label: 'Quit Voxa', click: () => app.quit() },
    ]),
  );
  tray.on('click', show);
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      gesture('cancel');
      win.hide();
    }
  });
  win.on('focus', () => badge.hide());
  win.on('blur', () => {
    if (busy) indicator(indicatorState);
  });
  win.webContents.on('did-start-navigation', ({ isSameDocument, isMainFrame }) => {
    if (isMainFrame && !isSameDocument && meetingId) {
      discardMeeting();
      indicator('');
    }
  });
  win.webContents.on('render-process-gone', () => {
    discardMeeting();
    native.stop();
    speech.cancel();
    writer.cancel();
    app.quit();
  });
  await win.loadURL(home);
  loaded = true;
  if (!background || reopen) show();
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, args) => {
    if (windows && login.automatic(args)) return;
    if (loaded) show();
    else reopen = true;
  });
  app.on('activate', () => {
    if (loaded) show();
  });
  app.on('before-quit', () => {
    quitting = true;
    macRepeat.configure(false);
    globalShortcut.unregisterAll();
    cancelMacPaste(macDictation);
    macDictation?.enable(false);
    discardMeeting();
    native?.stop();
    speech?.close();
    writer?.cancel();
    tray?.destroy();
  });
  app
    .whenReady()
    .then(boot)
    .catch((err) => {
      dialog.showErrorBox('Could not open Voxa', err.message);
      app.quit();
    });
}
