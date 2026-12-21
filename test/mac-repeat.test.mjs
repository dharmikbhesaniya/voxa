import assert from 'node:assert/strict';
import test from 'node:test';
import { createMacRepeat } from '../desktop/mac-repeat.cjs';

function fixture() {
  const state = { blocked: false, writes: [], flashes: 0, registrations: 0 };
  const key = 'Control+Command+V';
  const control = createMacRepeat({
    shortcuts: {
      register(combo, callback) {
        assert.equal(combo, key);
        state.registrations++;
        state.callback = callback;
        return true;
      },
      unregister(combo) {
        assert.equal(combo, key);
        state.callback = null;
      },
    },
    blocked: () => state.blocked,
    insert: async (text) => {
      state.writes.push(text);
      return !state.denied;
    },
    inserted: () => state.flashes++,
  });
  return { ...control, state };
}

test('repeat shortcut is opt-in and discards previous text on disable', async () => {
  const f = fixture();
  f.remember('disabled');
  assert.equal(await f.repeat(), false);
  f.configure(true);
  f.configure(true);
  assert.equal(f.state.registrations, 1);
  assert.equal(await f.repeat(), false);
  f.remember('ready');
  const callback = f.state.callback;
  assert.equal(await callback(), true);
  f.configure(false);
  assert.equal(f.state.callback, null);
  assert.equal(await callback(), false);
  f.configure(true);
  assert.equal(await f.repeat(), false);
  assert.deepEqual(f.state.writes, ['ready']);
});

test('accelerator and tray share focus, in-flight and lock protections', async () => {
  const f = fixture();
  f.configure(true);
  f.remember('draft');
  f.state.blocked = true;
  assert.equal(await f.state.callback(), false);
  f.state.blocked = false;
  const first = f.state.callback();
  assert.equal(await f.repeat(), false);
  assert.equal(await first, true);
  f.state.denied = true;
  assert.equal(await f.repeat(), false);
  f.remember('');
  assert.equal(await f.repeat(), false);
  assert.equal(f.state.flashes, 1);
  assert.deepEqual(f.state.writes, ['draft', 'draft']);
});
