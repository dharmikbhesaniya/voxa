const TAP_MS = 260;
const SECOND_TAP_MS = 390;

export const volumeKeys = { VolumeUp: 'Volume up', VolumeDown: 'Volume down' };
export const macKeys = {
  Fn: 'Fn',
  FnOption: 'Fn + Option',
  RightOption: 'Right Option',
  ...volumeKeys,
};

export const CUSTOM_MOD_ORDER = [
  ['fn', 'Fn'],
  ['ctrl', 'Ctrl'],
  ['option', 'Option'],
  ['shift', 'Shift'],
  ['cmd', 'Command'],
];

// US ANSI macOS virtual key codes (HIToolbox/Events.h) keyed by KeyboardEvent.code.
export const MAC_KEY_CODES = {
  KeyA: { code: 0x00, label: 'A' },
  KeyS: { code: 0x01, label: 'S' },
  KeyD: { code: 0x02, label: 'D' },
  KeyF: { code: 0x03, label: 'F' },
  KeyH: { code: 0x04, label: 'H' },
  KeyG: { code: 0x05, label: 'G' },
  KeyZ: { code: 0x06, label: 'Z' },
  KeyX: { code: 0x07, label: 'X' },
  KeyC: { code: 0x08, label: 'C' },
  KeyV: { code: 0x09, label: 'V' },
  KeyB: { code: 0x0b, label: 'B' },
  KeyQ: { code: 0x0c, label: 'Q' },
  KeyW: { code: 0x0d, label: 'W' },
  KeyE: { code: 0x0e, label: 'E' },
  KeyR: { code: 0x0f, label: 'R' },
  KeyY: { code: 0x10, label: 'Y' },
  KeyT: { code: 0x11, label: 'T' },
  Digit1: { code: 0x12, label: '1' },
  Digit2: { code: 0x13, label: '2' },
  Digit3: { code: 0x14, label: '3' },
  Digit4: { code: 0x15, label: '4' },
  Digit6: { code: 0x16, label: '6' },
  Digit5: { code: 0x17, label: '5' },
  Equal: { code: 0x18, label: '=' },
  Digit9: { code: 0x19, label: '9' },
  Digit7: { code: 0x1a, label: '7' },
  Minus: { code: 0x1b, label: '-' },
  Digit8: { code: 0x1c, label: '8' },
  Digit0: { code: 0x1d, label: '0' },
  BracketRight: { code: 0x1e, label: ']' },
  KeyO: { code: 0x1f, label: 'O' },
  KeyU: { code: 0x20, label: 'U' },
  BracketLeft: { code: 0x21, label: '[' },
  KeyI: { code: 0x22, label: 'I' },
  KeyP: { code: 0x23, label: 'P' },
  Enter: { code: 0x24, label: 'Return' },
  KeyL: { code: 0x25, label: 'L' },
  KeyJ: { code: 0x26, label: 'J' },
  Quote: { code: 0x27, label: "'" },
  KeyK: { code: 0x28, label: 'K' },
  Semicolon: { code: 0x29, label: ';' },
  Backslash: { code: 0x2a, label: '\\' },
  Comma: { code: 0x2b, label: ',' },
  Slash: { code: 0x2c, label: '/' },
  KeyN: { code: 0x2d, label: 'N' },
  KeyM: { code: 0x2e, label: 'M' },
  Period: { code: 0x2f, label: '.' },
  Tab: { code: 0x30, label: 'Tab' },
  Space: { code: 0x31, label: 'Space' },
  Backquote: { code: 0x32, label: '`' },
  Backspace: { code: 0x33, label: 'Delete' },
  MetaRight: { code: 0x36, label: 'Right Command', mod: 'cmd' },
  MetaLeft: { code: 0x37, label: 'Left Command', mod: 'cmd' },
  ShiftLeft: { code: 0x38, label: 'Left Shift', mod: 'shift' },
  CapsLock: { code: 0x39, label: 'Caps Lock' },
  AltLeft: { code: 0x3a, label: 'Left Option', mod: 'option' },
  ControlLeft: { code: 0x3b, label: 'Left Control', mod: 'ctrl' },
  ShiftRight: { code: 0x3c, label: 'Right Shift', mod: 'shift' },
  AltRight: { code: 0x3d, label: 'Right Option', mod: 'option' },
  ControlRight: { code: 0x3e, label: 'Right Control', mod: 'ctrl' },
  F17: { code: 0x40, label: 'F17', fKey: true },
  F18: { code: 0x4f, label: 'F18', fKey: true },
  F19: { code: 0x50, label: 'F19', fKey: true },
  F20: { code: 0x5a, label: 'F20', fKey: true },
  F5: { code: 0x60, label: 'F5', fKey: true },
  F6: { code: 0x61, label: 'F6', fKey: true },
  F7: { code: 0x62, label: 'F7', fKey: true },
  F3: { code: 0x63, label: 'F3', fKey: true },
  F8: { code: 0x64, label: 'F8', fKey: true },
  F9: { code: 0x65, label: 'F9', fKey: true },
  F11: { code: 0x67, label: 'F11', fKey: true },
  F13: { code: 0x69, label: 'F13', fKey: true },
  F16: { code: 0x6a, label: 'F16', fKey: true },
  F14: { code: 0x6b, label: 'F14', fKey: true },
  F10: { code: 0x6d, label: 'F10', fKey: true },
  F12: { code: 0x6f, label: 'F12', fKey: true },
  F15: { code: 0x71, label: 'F15', fKey: true },
  Home: { code: 0x73, label: 'Home' },
  PageUp: { code: 0x74, label: 'Page Up' },
  Delete: { code: 0x75, label: 'Forward Delete' },
  F4: { code: 0x76, label: 'F4', fKey: true },
  End: { code: 0x77, label: 'End' },
  F2: { code: 0x78, label: 'F2', fKey: true },
  PageDown: { code: 0x79, label: 'Page Down' },
  F1: { code: 0x7a, label: 'F1', fKey: true },
  ArrowLeft: { code: 0x7b, label: 'Left Arrow' },
  ArrowRight: { code: 0x7c, label: 'Right Arrow' },
  ArrowDown: { code: 0x7d, label: 'Down Arrow' },
  ArrowUp: { code: 0x7e, label: 'Up Arrow' },
};

export function formatCustomShortcut(modifiers, keyLabelText = '') {
  const parts = CUSTOM_MOD_ORDER.filter(([id]) => modifiers?.[id]).map(([, label]) => label);
  if (keyLabelText) parts.push(keyLabelText);
  return parts.join(' + ');
}

export function normalizeCustomShortcut(custom) {
  if (!custom || typeof custom !== 'object' || typeof custom.modifiers !== 'object' || !custom.modifiers)
    return null;
  const modifiers = {};
  let hasMod = false;
  for (const [id] of CUSTOM_MOD_ORDER) {
    modifiers[id] = custom.modifiers[id] === true;
    if (modifiers[id]) hasMod = true;
  }
  const keyCode =
    custom.keyCode === null || custom.keyCode === undefined
      ? null
      : Number.isInteger(custom.keyCode) && custom.keyCode >= 0 && custom.keyCode <= 127
        ? custom.keyCode
        : -1;
  if (keyCode === -1 || (!hasMod && keyCode === null)) return null;
  const label =
    typeof custom.label === 'string' && custom.label.trim()
      ? custom.label.trim().slice(0, 80)
      : formatCustomShortcut(modifiers, keyCode !== null ? 'Key ' + keyCode : '');
  return { label, modifiers, keyCode };
}

export const keyLabel = (key, custom) => {
  if (key === 'Off') return 'Off';
  if (key === 'Custom') return custom?.label || 'Custom shortcut';
  return macKeys[key] || key;
};

const systemClock = {
  now: () => performance.now(),
  setTimeout: (fn, delay) => setTimeout(fn, delay),
  clearTimeout: (id) => clearTimeout(id),
};

/** Start on the first keydown so a double tap never clips the start of speech.
 * The owner manages microphone and inference promises separately from gestures.
 */
export function createShortcut({ start, stop, cancel }, clock = systemClock) {
  let mode = 'idle';
  let pressedAt = null;
  let timer = null;
  let deadline = 0;

  function clearWait() {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  }

  function finish(callback) {
    if (mode === 'idle') return;
    clearWait();
    mode = 'idle';
    // Keep the physical key latched until keyup, including after Escape.
    return callback();
  }

  return {
    get mode() {
      return mode;
    },

    down() {
      if (pressedAt !== null) return;
      const now = clock.now();
      // A busy renderer can delay the expiry callback past the next keydown.
      if (mode === 'waiting' && now >= deadline) finish(cancel);
      pressedAt = now;
      if (mode === 'locked') return finish(stop);
      if (mode === 'waiting') {
        clearWait();
        mode = 'locked';
        return;
      }
      mode = 'held';
      return start();
    },

    up() {
      if (pressedAt === null) return;
      const now = clock.now();
      const duration = now - pressedAt;
      pressedAt = null;
      if (mode !== 'held') return;
      if (duration >= TAP_MS) return finish(stop);
      mode = 'waiting';
      deadline = now + SECOND_TAP_MS;
      timer = clock.setTimeout(() => finish(cancel), SECOND_TAP_MS);
    },

    toggle() {
      if (mode !== 'idle') return finish(stop);
      mode = 'locked';
      return start();
    },

    cancel() {
      return finish(cancel);
    },

    reset() {
      clearWait();
      mode = 'idle';
      pressedAt = null;
    },
  };
}
