import test from 'node:test';
import assert from 'node:assert/strict';
import { createMacDictation } from '../desktop/mac-dictation.cjs';

function fixture() {
  const events = [],
    writes = [],
    released = [],
    statuses = [],
    timers = new Map();
  let time = 0;
  const f = {
    events,
    writes,
    released,
    statuses,
    timers,
    held: false,
    checked: [],
    permission: 'ready',
    busy: false,
    target: { app: 'TextEdit', privateHandle: 'not exposed' },
    poll(held, elapsed = 15) {
      time += elapsed;
      f.held = held;
      timers.get(15)?.();
    },
    down() {
      f.poll(true);
      f.poll(true, 75);
    },
  };
  const control = createMacDictation({
    permission: () => f.permission,
    blocked: () => f.busy,
    shortcut: (e) => events.push(e),
    statusChanged: (s) => statuses.push(s),
    repeat: (fn, ms) => {
      timers.set(ms, fn);
      return ms;
    },
    clear: (id) => timers.delete(id),
    now: () => time,
    access: () => ({
      keyState: (name) => {
        f.checked.push(name);
        return f.held ? (f.chord ? 'blocked' : 'down') : 'up';
      },
      capture: () => {
        if (f.releaseDuringCapture) f.held = false;
        return f.target;
      },
      insert: (target, text) => {
        if (f.failure) throw new Error('Failed to insert');
        writes.push({ target, text });
        return true;
      },
      release: (target) => released.push(target),
      close: () => {
        f.closed = true;
      },
    }),
  });
  return Object.assign(f, control);
}

test('Mac Fn needs opt-in and both permissions before monitoring begins', () => {
  const f = fixture();
  f.down();
  assert.equal(f.timers.size, 0);
  f.permission = 'microphone';
  assert.equal(f.enable(true), 'microphone');
  assert.ok(!f.timers.has(15));
  f.permission = 'accessibility';
  f.timers.get(1800)();
  assert.ok(!f.timers.has(15));
  f.permission = 'ready';
  f.timers.get(1800)();
  assert.deepEqual(f.statuses, ['microphone', 'accessibility', 'ready']);
  f.down();
  assert.deepEqual(f.events, []); // already held when permission arrived
  f.poll(false);
  f.down();
  assert.equal(f.events.length, 1);
  f.enable(false);
  assert.equal(f.events[1], 'cancel');
  assert.ok(f.closed);
  assert.equal(f.timers.size, 0);
  assert.equal(f.released.length, 1);
});

test('Fn taps and presses beginning during another session are ignored', () => {
  const f = fixture();
  f.enable(true);
  f.poll(true);
  f.poll(false);
  f.busy = true;
  f.down();
  f.busy = false;
  f.poll(true, 300);
  f.poll(false);
  assert.deepEqual(f.events, []);
  f.down();
  f.poll(true, 400);
  f.poll(false);
  f.poll(false);
  assert.equal(f.events.length, 2);
  assert.equal(f.events[1], 'fn-up');
});

test('only the issued one-use token can insert after Fn release', () => {
  const f = fixture();
  f.enable(true);
  f.down();
  const { target, type } = f.events[0];
  assert.equal(type, 'fn-down');
  assert.equal(target.app, 'TextEdit');
  assert.equal(target.privateHandle, undefined);
  assert.ok(target.id);
  assert.equal(f.insert(target.id, 'too soon'), false);
  f.poll(false);
  assert.equal(f.insert('other', 'wrong token'), false);
  assert.equal(f.insert(target.id, 'Hello 👋'), true);
  assert.equal(f.insert(target.id, 'duplicate'), false);
  f.finish();
  assert.deepEqual(f.writes, [{ target: f.target, text: 'Hello 👋' }]);
  assert.deepEqual(f.released, [f.target]);
  f.down();
  assert.notEqual(target.id, f.events[2].target.id);
});

test('unsupported fields get no authority to write elsewhere', () => {
  const f = fixture();
  f.enable(true);
  f.target = null;
  f.down();
  f.poll(false);
  assert.equal(f.events[0].target.id, '');
  assert.equal(f.insert('', 'elsewhere'), false);
  f.finish();
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.released, []);
});

for (const name of ['RightOption', 'VolumeUp', 'VolumeDown']) {
  test(name + ' starts at 450 ms and issues one release and one insertion', () => {
    const f = fixture();
    assert.equal(f.enable(true, name), 'ready');
    f.poll(true);
    f.poll(true, 449);
    f.poll(false);
    assert.deepEqual(f.events, []);
    f.poll(true);
    f.poll(true, 450);
    f.poll(true, 100);
    const { type, target } = f.events[0];
    assert.equal(type, 'fn-down');
    assert.ok(f.checked.every((key) => key === name));
    assert.equal(f.insert(target.id, 'early'), false);
    f.poll(false);
    f.poll(false);
    f.poll(true);
    f.poll(false);
    assert.deepEqual(f.events.slice(1), ['fn-up']);
    assert.ok(f.insert(target.id, 'hello'));
    assert.equal(f.insert(target.id, 'twice'), false);
    assert.equal(f.writes.length, 1);
  });
}

test('volume holds outside a supported target do not record', () => {
  const f = fixture();
  f.target = null;
  f.enable(true, 'VolumeDown');
  f.poll(true);
  f.poll(true, 500);
  f.poll(false);
  assert.deepEqual(f.events, []);
  f.enable(true, 'RightOption');
  f.poll(true);
  f.poll(true, 500);
  assert.equal(f.events[0].target.id, '');
});

test('changing the shortcut cancels active and pending holds and ignores an already-down key', () => {
  const f = fixture();
  f.enable(true);
  f.down();
  const { target } = f.events[0];
  f.enable(true, 'VolumeDown');
  assert.equal(f.events[1], 'cancel');
  assert.deepEqual(f.released, [f.target]);
  f.poll(true, 600);
  f.poll(false);
  assert.equal(f.insert(target.id, 'old'), false);
  f.poll(true);
  f.enable(true, 'RightOption');
  f.poll(true, 600);
  f.poll(false);
  assert.equal(f.events.length, 2);
  f.poll(true);
  f.enable(true, 'RightOption'); // an unrelated settings save must not reset the hold
  f.poll(true, 450);
  assert.equal(f.events[2].type, 'fn-down');
  assert.equal(f.enable(true, '__proto__'), 'error');
  assert.equal(f.events[3], 'cancel');
  assert.equal(f.timers.size, 0);
});

test('modifier chords cancel and stay suppressed until the physical key comes up', () => {
  const f = fixture();
  f.enable(true);
  f.chord = true;
  f.down();
  f.chord = false;
  f.down();
  assert.deepEqual(f.events, []);
  f.poll(false);
  f.down();
  f.chord = true;
  f.poll(true);
  f.chord = false;
  f.down();
  f.poll(false);
  assert.deepEqual(f.events.slice(1), ['cancel']);
  assert.equal(f.insert(f.events[0].target.id, 'no'), false);
});

test('release while checking the editor drops the target without opening the mic', () => {
  const f = fixture();
  f.releaseDuringCapture = true;
  f.enable(true, 'VolumeUp');
  f.poll(true);
  f.poll(true, 500);
  f.poll(false);
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.released, [f.target]);
});

for (const reason of ['lock', 'cancel', 'lost permission', 'exception', 'oversize']) {
  test('Fn discards its destination on ' + reason, () => {
    const f = fixture();
    f.enable(true);
    f.down();
    f.poll(false);
    if (reason === 'lock') {
      f.pause(true);
      assert.equal(f.events.at(-1), 'cancel');
      f.down();
      f.pause(false);
      f.down();
      assert.equal(f.events.length, 3);
    }
    if (reason === 'cancel') f.finish();
    if (reason === 'lost permission') f.permission = 'accessibility';
    if (reason === 'exception') f.failure = true;
    const token = f.events[0].target.id;
    assert.equal(f.insert(token, reason === 'oversize' ? 'x'.repeat(200001) : 'test'), false);
    f.permission = 'ready';
    f.failure = false;
    assert.equal(f.insert(token, 'retry'), false);
    assert.equal(f.released.length, 1);
    assert.deepEqual(f.writes, []);
  });
}
