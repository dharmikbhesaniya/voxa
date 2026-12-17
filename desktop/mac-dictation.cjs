'use strict';

const { randomUUID } = require('node:crypto');

// Only a physical Fn hold can issue a single-use insertion token. The renderer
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
    enabled = false,
    paused = false,
    held = false;

  function finish() {
    active = false;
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
        held = native.fnHeld();
        timer = repeat(poll, 15);
      }
      return report('ready');
    } catch {
      return unavailable();
    }
  }
  function poll() {
    try {
      const down = native.fnHeld();
      if (!down) {
        pressedAt = undefined;
        if (held && active) shortcut('fn-up');
      } else if (!held) {
        if (!active && !blocked()) pressedAt = now();
      } else if (pressedAt !== undefined && now() - pressedAt >= 60) {
        // Filter taps and do not start halfway through an existing operation.
        pressedAt = undefined;
        if (!active && !blocked() && refresh() === 'ready') {
          target = native.capture();
          if (target) token = randomUUID();
          active = true;
          shortcut({ type: 'fn-down', target: { id: token || '', app: target?.app || '' } });
        }
      }
      held = down;
    } catch {
      unavailable();
    }
  }
  function enable(value) {
    if (!value) {
      enabled = false;
      stop();
      clear(check);
      check = undefined;
      native?.close();
      native = undefined;
      return report('off');
    }
    enabled = true;
    check ??= repeat(refresh, 1800);
    return refresh();
  }
  function insert(id, text) {
    if (!token || id !== token || !active || held) return false;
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
