'use strict';

const { randomUUID } = require('node:crypto');
const { CHROMIUM_APP_RE } = require('./mac-access.cjs');
const DEBUG = process.env.VOXA_DEBUG === '1';
const logInsert = (...args) => {
  if (DEBUG) console.log('[voxa-insert]', ...args);
};

const HOLD_MS = {
  Fn: 260,
  FnOption: 260,
  RightOption: 450,
  VolumeUp: 450,
  VolumeDown: 450,
  Custom: 260,
};
const DOUBLE_TAP_MS = 390;
const TAP_KEYS = new Set(['Fn', 'FnOption', 'RightOption', 'Custom']);
const MOD_IDS = ['fn', 'ctrl', 'option', 'shift', 'cmd'];

function sanitizeCustom(custom) {
  if (!custom || typeof custom !== 'object' || !custom.modifiers || typeof custom.modifiers !== 'object')
    return null;
  const modifiers = {};
  let hasMod = false;
  for (const id of MOD_IDS) {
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
  return {
    label: typeof custom.label === 'string' ? custom.label.trim().slice(0, 80) : '',
    modifiers,
    keyCode,
  };
}

function sameCustom(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.keyCode === b.keyCode &&
    a.label === b.label &&
    MOD_IDS.every((id) => a.modifiers[id] === b.modifiers[id])
  );
}

// Only a physical hold or double-tap can issue a single-use insertion token.
// The renderer never gets an AX handle and cannot choose a process or synthesize shortcuts.
function createMacDictation({
  access = () => require('./mac-access.cjs').createMacAccess(),
  permission,
  blocked,
  shortcut,
  statusChanged,
  repeat = setInterval,
  clear = clearInterval,
  now = () => performance.now(),
}) {
  let native, timer, check, active, token, target, pressedAt, tapDeadline;
  let status = 'off',
    key = 'Fn',
    customShortcut = null,
    enabled = false,
    insertEnabled = true,
    handsFreeEnabled = true,
    paused = false,
    generation = 0,
    delivering = false,
    mode = 'idle',
    awaitingRelease = false,
    held = false;

  function finish() {
    active = false;
    mode = 'idle';
    awaitingRelease = false;
    token = undefined;
    tapDeadline = undefined;
    if (target) native.release(target);
    target = undefined;
  }
  function stop() {
    generation++;
    if (active) shortcut('cancel');
    finish();
    clear(timer);
    timer = pressedAt = tapDeadline = undefined;
  }
  function report(next) {
    if (status !== next) statusChanged(next);
    return (status = next);
  }
  function unavailable() {
    stop();
    clear(check);
    check = undefined;
    return report('error');
  }
  function readKey() {
    return key === 'Custom' ? native.keyState('Custom', customShortcut) : native.keyState(key);
  }
  function refresh() {
    if (!enabled || paused) return status;
    try {
      const reason = permission(insertEnabled);
      if (reason !== 'ready') {
        stop();
        return report(reason);
      }
      if (!timer) {
        native ??= access();
        // Ignore a key already held while launching, unlocking or opting in.
        held = readKey() !== 'up';
        timer = repeat(poll, 15);
      }
      return report('ready');
    } catch {
      return unavailable();
    }
  }
  function start(nextMode) {
    if (delivering || active || blocked() || refresh() !== 'ready') return;
    target = insertEnabled ? native.capture() : null;
    if (!target && insertEnabled && !key.startsWith('Volume')) target = native.captureAny?.() || null;
    // Ordinary volume adjustments outside an editor must not record.
    // AX calls can block briefly, so recheck the shortcut before starting.
    const current = readKey();
    if (
      (insertEnabled && !target && key.startsWith('Volume')) ||
      current === 'blocked' ||
      (nextMode === 'hold' && current !== 'down')
    ) {
      finish();
      return;
    }
    if (target) token = randomUUID();
    active = true;
    mode = nextMode;
    awaitingRelease = nextMode === 'hold';
    shortcut({
      type: 'fn-down',
      mode: nextMode,
      target: {
        id: token || '',
        app: target?.app || '',
        bundleId: target?.bundleId || '',
        domain: target?.domain || '',
        roleName: target?.roleName || '',
      },
    });
  }
  function poll() {
    try {
      const current = now();
      if (tapDeadline !== undefined && current > tapDeadline) tapDeadline = undefined;
      const state = readKey();
      const tapAllowed = handsFreeEnabled && TAP_KEYS.has(key);
      if (state === 'up') {
        if (pressedAt !== undefined) {
          pressedAt = undefined;
          if (!active && tapAllowed) tapDeadline = current + DOUBLE_TAP_MS;
        }
        if (awaitingRelease) {
          awaitingRelease = false;
          mode = 'stopping';
          shortcut('fn-up');
        }
      } else if (state === 'blocked') {
        // A modifier chord is not a release. Latch it until the chosen key
        // comes up so dropping the modifier cannot start a new recording.
        pressedAt = undefined;
        tapDeadline = undefined;
        if (awaitingRelease) {
          shortcut('cancel');
          finish();
        }
      } else if (!held) {
        if (active && mode === 'locked' && !awaitingRelease) {
          awaitingRelease = true;
        } else if (!active && !blocked()) {
          if (tapAllowed && tapDeadline !== undefined && current <= tapDeadline) {
            tapDeadline = undefined;
            pressedAt = undefined;
            start('locked');
          } else {
            tapDeadline = undefined;
            pressedAt = current;
          }
        }
      } else if (pressedAt !== undefined && current - pressedAt >= HOLD_MS[key]) {
        // Filter taps and do not start halfway through an existing operation.
        pressedAt = undefined;
        tapDeadline = undefined;
        start('hold');
      }
      held = state !== 'up';
    } catch {
      unavailable();
    }
  }
  function enable(value, nextKey = 'Fn', options = {}) {
    const nextInsert = options?.insert !== false;
    const nextHandsFree = options?.handsFree !== false;
    const nextCustom = nextKey === 'Custom' ? sanitizeCustom(options?.custom) : null;
    if (
      !value ||
      typeof nextKey !== 'string' ||
      !Object.hasOwn(HOLD_MS, nextKey) ||
      (nextKey === 'Custom' && !nextCustom)
    ) {
      enabled = false;
      insertEnabled = nextInsert;
      handsFreeEnabled = nextHandsFree;
      customShortcut = nextCustom;
      stop();
      clear(check);
      check = undefined;
      native?.close();
      native = undefined;
      return report(value && nextKey !== 'Custom' ? 'error' : 'off');
    }
    if (key !== nextKey || insertEnabled !== nextInsert || !sameCustom(customShortcut, nextCustom)) {
      stop();
      key = nextKey;
      insertEnabled = nextInsert;
      customShortcut = nextCustom;
    }
    if (handsFreeEnabled !== nextHandsFree) {
      handsFreeEnabled = nextHandsFree;
      if (!handsFreeEnabled) tapDeadline = undefined;
    }
    enabled = true;
    check ??= repeat(refresh, 1800);
    return refresh();
  }
  function insert(id, text) {
    if (delivering || !insertEnabled || !token || id !== token || !active || held || awaitingRelease)
      return false;
    try {
      if (
        typeof text !== 'string' ||
        !text.trim() ||
        text.length > 200000 ||
        !enabled ||
        paused ||
        permission(true) !== 'ready'
      )
        return false;
      return native.insert(target, text) === true;
    } catch {
      return false;
    } finally {
      finish();
    }
  }
  function available(bridge) {
    return enabled && insertEnabled && !paused && native === bridge && permission(true) === 'ready';
  }
  async function deliver(bridge, destination, text, pasteFn, options, valid) {
    const pasteMode = options.pasteMode ?? 'smart';
    if (!['smart', 'paste', 'direct'].includes(pasteMode)) return false;
    const pressEnter = options.pressEnter === true;
    if (typeof text !== 'string' || text.length > 200000 || text.includes('\0') || !valid())
      return false;
    if (!text.trim()) {
      return (
        pressEnter &&
        bridge.canPasteTarget?.(destination) === true &&
        (await bridge.postEnter?.(destination, valid)) === true
      );
    }

    const sendEnter = async (current = () => true) => {
      if (!pressEnter || !bridge.postEnter) return;
      await new Promise((r) => setTimeout(r, 90));
      if (valid() && current()) await bridge.postEnter(destination, () => valid() && current());
    };
    const direct =
      !destination.pasteOnly &&
      (pasteMode === 'direct' ||
        (pasteMode === 'smart' && !CHROMIUM_APP_RE.test(destination.app || '')));
    if (direct && bridge.insert(destination, text) === true) {
      await sendEnter();
      return true;
    }
    if (pasteMode === 'direct' || !pasteFn || bridge.canPasteTarget?.(destination) !== true)
      return false;
    const post = (current = () => true) =>
      valid() && current() && bridge.postPaste(destination, () => valid() && current());
    return (await pasteFn(destination, post, sendEnter)) === true;
  }

  async function insertWithFallback(id, text, pasteFn, options = {}) {
    if (delivering || !insertEnabled || !token || id !== token || !active || held || awaitingRelease)
      return false;
    const bridge = native;
    delivering = true;
    try {
      return await deliver(
        bridge,
        target,
        text,
        pasteFn,
        options,
        () => token === id && active && available(bridge),
      );
    } catch (err) {
      logInsert('error:', err?.message || err);
      return false;
    } finally {
      delivering = false;
      if (token === id) finish();
    }
  }

  // The main process supplies its own last transcript. This action never
  // grants the renderer an insertion token or replays a submit keyword.
  async function insertLast(text, pasteFn, { pasteMode = 'smart' } = {}) {
    const bridge = native;
    const started = generation;
    const valid = () => generation === started && !active && !held && !blocked() && available(bridge);
    if (delivering || !bridge || !valid() || typeof text !== 'string' || !text.trim()) return false;
    delivering = true;
    let destination;
    try {
      destination = bridge.capture() || (pasteMode !== 'direct' && bridge.captureAny?.());
      if (!destination) return false;
      return await deliver(bridge, destination, text, pasteFn, { pasteMode }, valid);
    } catch {
      return false;
    } finally {
      delivering = false;
      if (destination) bridge.release(destination);
    }
  }

  function pasteboard() {
    if (!native || !available(native)) return null;
    const { savePasteboard, writeTransientText, restorePasteboard, pasteboardChangeCount } = native;
    return { savePasteboard, writeTransientText, restorePasteboard, pasteboardChangeCount };
  }
  function detectMeeting() {
    native ??= access();
    return native.detectMeeting?.() || null;
  }
  function modifiers() {
    native ??= access();
    return native.readModifiers();
  }
  function pause(value) {
    paused = value;
    if (paused) stop();
    else refresh();
  }
  return {
    enable,
    finish,
    insert,
    insertWithFallback,
    insertLast,
    pasteboard,
    detectMeeting,
    modifiers,
    pause,
  };
}

module.exports = { createMacDictation };
