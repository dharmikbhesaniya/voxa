'use strict';
const { contextBridge, ipcRenderer: ipc } = require('electron');
const listen = (topic) => (fn) => {
  ipc.on(topic, (_e, value) => fn(value));
};
if (location.pathname === '/badge.html') {
  contextBridge.exposeInMainWorld('listenBadge', listen('badge'));
} else if (location.pathname === '/index.html') {
  const bridge = {
    onShortcut: listen('shortcut'),
    onProgress: listen('progress'),
    onError: listen('error-message'),
    onMacStatus: listen('mac-status'),
    onMeetingLevel: listen('meeting-level'),
  };
  for (const name of [
    'init',
    'save',
    'reset',
    'bind',
    'login',
    'load',
    'transcribe',
    'models',
    'rewrite',
    'abort',
    'indicate',
    'show',
    'target',
    'paste',
    'setupMac',
    'ignoreMac',
    'insertMac',
    'setLastTranscript',
    'pasteLast',
    'pauseMac',
    'readMacModifiers',
    'detectMeeting',
    'startMeetingLoopback',
    'stopMeetingLoopback',
    'mergeMeetingSegments',
    'summarizeMeeting',
    'meetingMarkdown',
    'selection',
    'copy',
    'mic',
    'export',
  ]) {
    bridge[name] = (...args) => ipc.invoke(name, ...args);
  }
  contextBridge.exposeInMainWorld('voxa', bridge);
}
