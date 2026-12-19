const TAP_MS = 260;
const SECOND_TAP_MS = 390;

export const volumeKeys = { VolumeUp: 'Volume up', VolumeDown: 'Volume down' };
export const macKeys = { Fn: 'Fn', RightOption: 'Right Option', ...volumeKeys };
export const keyLabel = (key) => macKeys[key] || key;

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
