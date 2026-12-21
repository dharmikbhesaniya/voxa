'use strict';

// The tray item and accelerator use the same opt-in and insertion policy.
// Keep only an in-memory copy, and revoke it on disable, lock and quit.
function createMacRepeat({ shortcuts, blocked, insert, inserted }) {
  const key = 'Control+Command+V';
  let enabled = false;
  let registered = false;
  let running = false;
  let last = '';

  function remember(value) {
    last = enabled && typeof value === 'string' && value.length <= 200000 && value.trim() ? value : '';
  }

  async function repeat() {
    if (!enabled || !last || running || blocked()) return false;
    running = true;
    try {
      const success = await insert(last);
      if (success) inserted();
      return !!success;
    } catch {
      // An unavailable target is never permission to copy the text instead.
      return false;
    } finally {
      running = false;
    }
  }

  function configure(allow) {
    enabled = allow;
    if (!enabled) {
      last = '';
      if (registered) shortcuts.unregister(key);
      registered = false;
    } else if (!registered) {
      try {
        registered = shortcuts.register(key, repeat);
      } catch {
        // Another app may own the accelerator. The tray action is independent.
        registered = false;
      }
    }
  }
  return { configure, remember, repeat };
}

module.exports = { createMacRepeat };
