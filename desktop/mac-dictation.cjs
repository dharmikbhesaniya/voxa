'use strict';

const { randomUUID } = require('node:crypto');

const HOLD_MS = { Fn: 60, RightOption: 450, VolumeUp: 450, VolumeDown: 450 };

// Only a physical hold can issue a single-use insertion token. The renderer
// never gets an AX handle and cannot choose a process or synthesize shortcuts.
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
  let native, timer, check, active, token, target, pressedAt;
  let status = 'off',
    key = 'Fn',
    enabled = false,
    paused = false,
    awaitingRelease = false,
    held = false;

  function finish() {
    active = false;
    awaitingRelease = false;
    token = undefined;
    if (target) native.release(target);
    target = undefined;
  }
  function stop() {
    if (active) shortcut('cancel');
    finish();
    clear(timer);
    timer = pressedAt = undefined;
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
  function refresh() {
    if (!enabled || paused) return status;
    try {
      const reason = permission();
      if (reason !== 'ready') {
        stop();
        return report(reason);
      }
      if (!timer) {
        native ??= access();
        // Ignore a key already held while launching, unlocking or opting in.
        held = native.keyState(key) !== 'up';
        timer = repeat(poll, 15);
      }
      return report('ready');
    } catch {
      return unavailable();
    }
  }
  function poll() {
    try {
      const state = native.keyState(key);
      if (state === 'up') {
        pressedAt = undefined;
        if (awaitingRelease) {
          awaitingRelease = false;
          shortcut('fn-up');
        }
      } else if (state === 'blocked') {
        // A modifier chord is not a release. Latch it until the chosen key
        // comes up so dropping the modifier cannot start a new recording.
        pressedAt = undefined;
        if (awaitingRelease) {
          shortcut('cancel');
          finish();
        }
      } else if (!held) {
        if (!active && !blocked()) pressedAt = now();
      } else if (pressedAt !== undefined && now() - pressedAt >= HOLD_MS[key]) {
        // Filter taps and do not start halfway through an existing operation.
        pressedAt = undefined;
        if (!active && !blocked() && refresh() === 'ready') {
          target = native.capture();
          // Ordinary volume adjustments outside an editor must not record.
          // AX calls can block briefly, so recheck the hold before starting.
          if ((!target && key.startsWith('Volume')) || native.keyState(key) !== 'down') {
            finish();
            return;
          }
          if (target) token = randomUUID();
          active = true;
          awaitingRelease = true;
          shortcut({ type: 'fn-down', target: { id: token || '', app: target?.app || '' } });
        }
      }
      held = state !== 'up';
    } catch {
      unavailable();
    }
  }
  function enable(value, nextKey = 'Fn') {
    if (!value || typeof nextKey !== 'string' || !Object.hasOwn(HOLD_MS, nextKey)) {
      enabled = false;
      stop();
      clear(check);
      check = undefined;
      native?.close();
      native = undefined;
      return report(value ? 'error' : 'off');
    }
    if (key !== nextKey) {
      stop();
      key = nextKey;
    }
    enabled = true;
    check ??= repeat(refresh, 1800);
    return refresh();
  }
  function insert(id, text) {
    if (!token || id !== token || !active || held || awaitingRelease) return false;
    try {
      if (
        typeof text !== 'string' ||
        !text.trim() ||
        text.length > 200000 ||
        !enabled ||
        paused ||
        permission() !== 'ready'
      )
        return false;
      return native.insert(target, text) === true;
    } catch {
      return false;
    } finally {
      finish();
    }
  }
  function pause(value) {
    paused = value;
    if (paused) stop();
    else refresh();
  }
  return { enable, finish, insert, pause };
}

module.exports = { createMacDictation };
