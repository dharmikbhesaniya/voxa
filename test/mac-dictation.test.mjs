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
      f.poll(true, 275);
    },
  };
  const control = createMacDictation({
    permission: (needsAccessibility) =>
      typeof f.permission === 'function' ? f.permission(needsAccessibility) : f.permission,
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
      keyState: (name, custom) => {
        f.checked.push(custom ? name + ':' + custom.label : name);
        return f.held ? (f.chord ? 'blocked' : 'down') : 'up';
      },
      readModifiers: () => ({ fn: false, ctrl: false, option: false, shift: false, cmd: false }),
      capture: () => {
        if (f.releaseDuringCapture) f.held = false;
        return f.target;
      },
      canPasteTarget: () => true,
      postPaste: (target, current) => {
        if (!current()) return false;
        writes.push({ target, paste: true });
        return true;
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
  f.poll(false, 400); // expire tap window before next gesture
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

for (const name of ['Fn', 'FnOption', 'RightOption']) {
  test(name + ' double-tap locks hands-free and a third press stops and inserts', () => {
    const f = fixture();
    assert.equal(f.enable(true, name), 'ready');
    // Tap 1
    f.poll(true);
    f.poll(false, 120);
    assert.deepEqual(f.events, []);
    // Tap 2 within 390 ms locks immediately and survives release
    f.poll(true, 200);
    assert.equal(f.events.length, 1);
    assert.equal(f.events[0].type, 'fn-down');
    assert.equal(f.events[0].mode, 'locked');
    assert.ok(f.events[0].target.id);
    f.poll(false, 120);
    // Modifier chords while locked do not cancel hands-free recording
    f.chord = true;
    f.poll(true, 500);
    f.chord = false;
    f.poll(false, 50);
    assert.equal(f.events.length, 1);
    // Tap 3 stops on release and allows insertion
    f.poll(true, 500);
    assert.equal(f.events.length, 1);
    f.poll(false, 100);
    assert.deepEqual(f.events.slice(1), ['fn-up']);
    assert.equal(f.insert(f.events[0].target.id, 'Hands free'), true);
    assert.deepEqual(f.writes, [{ target: f.target, text: 'Hands free' }]);
  });
}

test('FnOption single tap expires cleanly and a late second tap becomes a hold', () => {
  const f = fixture();
  f.enable(true, 'FnOption');
  f.poll(true);
  f.poll(false, 100);
  f.poll(false, 400);
  assert.deepEqual(f.events, []);
  f.poll(true, 20);
  assert.deepEqual(f.events, []);
  f.poll(true, 260);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].mode, 'hold');
  f.poll(false, 100);
  assert.equal(f.events[1], 'fn-up');
});

test('FnOption works without Accessibility when direct insertion is off', () => {
  const f = fixture();
  f.permission = (needsAccessibility) => (needsAccessibility ? 'accessibility' : 'ready');
  assert.equal(f.enable(true, 'FnOption', { insert: false }), 'ready');
  f.poll(true);
  f.poll(true, 260);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].mode, 'hold');
  assert.equal(f.events[0].target.id, '');
  f.poll(false, 100);
  assert.equal(f.events[1], 'fn-up');
  assert.equal(f.insert('', 'hello'), false);
  assert.deepEqual(f.writes, []);
  // Turning direct insertion on immediately re-checks Accessibility
  assert.equal(f.enable(true, 'FnOption', { insert: true }), 'accessibility');
  assert.ok(!f.timers.has(15));
});

test('Custom shortcut supports hold, double-tap, and disables double-tap when handsFree is false', () => {
  const f = fixture();
  const custom = {
    label: 'Option + Space',
    modifiers: { fn: false, ctrl: false, option: true, shift: false, cmd: false },
    keyCode: 0x31,
  };
  // Unset custom shortcut stays cleanly off
  assert.equal(f.enable(true, 'Custom', { custom: null }), 'off');
  assert.ok(!f.timers.has(15));

  // With hands-free enabled: double-tap locks
  assert.equal(f.enable(true, 'Custom', { custom, handsFree: true }), 'ready');
  f.poll(true);
  f.poll(false, 100);
  f.poll(true, 180);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].mode, 'locked');
  f.poll(false, 100);
  f.poll(true, 200);
  f.poll(false, 100);
  assert.equal(f.events[1], 'fn-up');
  assert.equal(f.insert(f.events[0].target.id, 'custom text'), true);
  assert.ok(f.checked.every((c) => c === 'Custom:Option + Space'));

  // With hands-free disabled: double-tap never locks, hold still works
  assert.equal(f.enable(true, 'Custom', { custom, handsFree: false }), 'ready');
  f.events.length = 0;
  f.poll(true);
  f.poll(false, 100);
  f.poll(true, 180);
  f.poll(false, 100);
  assert.deepEqual(f.events, []);
  f.poll(true, 100);
  f.poll(true, 260);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].mode, 'hold');
  f.poll(false, 100);
  assert.equal(f.events[1], 'fn-up');
});

test('insertWithFallback uses Cmd+V paste for Antigravity IDE and pasteOnly targets, direct AX for native apps', async () => {
  const pasted = [];
  let canPaste = true;
  let captured = { app: 'Antigravity IDE' };
  let released = 0;
  let writes = 0;
  let time = 0;
  const timers = new Map();
  const events = [];
  const d = createMacDictation({
    permission: () => 'ready',
    blocked: () => false,
    shortcut: (e) => events.push(e),
    statusChanged: () => {},
    repeat: (fn, ms) => {
      timers.set(ms, fn);
      return ms;
    },
    clear: (id) => timers.delete(id),
    now: () => time,
    access: () => ({
      keyState: () => (dHeld ? 'down' : 'up'),
      readModifiers: () => ({ fn: false, ctrl: false, option: false, shift: false, cmd: false }),
      capture: () => (captured?.pasteOnly ? null : captured),
      captureAny: () => (captured?.pasteOnly ? captured : null),
      canPasteTarget: () => canPaste,
      postPaste: (t) => {
        pasted.push(t.app);
        return true;
      },
      postEnter: (t) => {
        pasted.push(t.app + ':ENTER');
        return true;
      },
      insert: () => {
        writes++;
        return true;
      },
      release: () => released++,
      close: () => {},
    }),
  });
  let dHeld = false;
  const poll = (h, ms = 15) => {
    time += ms;
    dHeld = h;
    timers.get(15)?.();
  };
  d.enable(true, 'FnOption');

  // 1. Antigravity IDE -> uses paste fallback, never writes via AXSelectedText
  poll(true);
  poll(true, 260);
  poll(false, 50);
  const id1 = events[0].target.id;
  assert.equal(await d.insertWithFallback(id1, 'Hello Antigravity', async (_t, post) => post()), true);
  assert.equal(writes, 0);
  assert.deepEqual(pasted, ['Antigravity IDE']);

  // 2. Native TextEdit -> uses direct AXSelectedText, never calls paste fallback
  captured = { app: 'TextEdit' };
  poll(true, 50);
  poll(true, 260);
  poll(false, 50);
  const id2 = events.at(-2).target.id;
  assert.equal(await d.insertWithFallback(id2, 'Hello TextEdit', async (_t, post) => post()), true);
  assert.equal(writes, 1);
  assert.deepEqual(pasted, ['Antigravity IDE']);

  // 3. pasteOnly target fails closed if canPasteTarget returns false
  captured = { app: 'Slack', pasteOnly: true };
  canPaste = false;
  poll(true, 50);
  poll(true, 260);
  poll(false, 50);
  const id3 = events.at(-2).target.id;
  assert.equal(await d.insertWithFallback(id3, 'Should not paste', async (_t, post) => post()), false);
  assert.equal(released, 3);
  assert.deepEqual(pasted, ['Antigravity IDE']);

  // 4. Paste + Enter and Enter-only trigger
  canPaste = true;
  captured = { app: 'Antigravity IDE' };
  poll(true, 50);
  poll(true, 260);
  poll(false, 50);
  const id4 = events.at(-2).target.id;
  assert.equal(
    await d.insertWithFallback(
      id4,
      'Send this',
      async (_t, post, sendEnter) => {
        const ok = await post();
        if (ok && sendEnter) await sendEnter();
        return ok;
      },
      { pressEnter: true },
    ),
    true,
  );
  assert.deepEqual(pasted.slice(-2), ['Antigravity IDE', 'Antigravity IDE:ENTER']);

  poll(true, 50);
  poll(true, 260);
  poll(false, 50);
  const id5 = events.at(-2).target.id;
  assert.equal(
    await d.insertWithFallback(
      id5,
      '',
      async () => {
        throw new Error('should not touch clipboard for enter-only');
      },
      { pressEnter: true },
    ),
    true,
  );
  assert.equal(pasted.at(-1), 'Antigravity IDE:ENTER');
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

test('FnOption starts hold at 260 ms and issues one release and one insertion', () => {
  const f = fixture();
  assert.equal(f.enable(true, 'FnOption'), 'ready');
  f.poll(true);
  f.poll(true, 259);
  f.poll(false);
  assert.deepEqual(f.events, []);
  f.poll(false, 400);
  f.poll(true);
  f.poll(true, 260);
  assert.equal(f.events[0].type, 'fn-down');
  assert.equal(f.events[0].mode, 'hold');
  assert.ok(f.checked.every((key) => key === 'FnOption'));
  assert.equal(f.insert(f.events[0].target.id, 'early'), false);
  f.poll(false);
  assert.deepEqual(f.events.slice(1), ['fn-up']);
  assert.equal(f.insert(f.events[0].target.id, 'hello'), true);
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

test('paste last obeys Direct only, including Chromium, and never falls back to a clipboard write', async () => {
  const f = fixture();
  let attempts = 0;
  const last = () =>
    f.insertLast(
      'repeat',
      () => {
        attempts++;
        return true;
      },
      { pasteMode: 'direct' },
    );
  assert.equal(await last(), false);
  f.enable(true);
  f.target = { app: 'Google Chrome' };
  assert.equal(await last(), true);
  assert.deepEqual(f.writes, [{ target: f.target, text: 'repeat' }]);
  f.target = { app: 'Google Chrome', pasteOnly: true };
  assert.equal(await last(), false);
  f.target = null;
  assert.equal(await last(), false);
  f.target = { app: 'TextEdit' };
  f.failure = true;
  assert.equal(await last(), false);
  assert.equal(attempts, 0);
  assert.equal(f.released.length, 3);
});

test('Fn Direct only refuses paste-only destinations and never touches the clipboard', async () => {
  for (const pasteOnly of [false, true]) {
    const f = fixture();
    f.target = { app: 'Google Chrome', pasteOnly };
    f.enable(true);
    f.down();
    f.poll(false);
    const id = f.events[0].target.id;
    let attempts = 0;
    const paste = () => {
      attempts++;
      return true;
    };
    assert.equal(await f.insertWithFallback(id, 'first', paste, { pasteMode: 'direct' }), !pasteOnly);
    assert.equal(await f.insertWithFallback(id, 'retry', paste), false);
    assert.equal(attempts, 0);
    assert.equal(f.writes.length, pasteOnly ? 0 : 1);
    assert.equal(f.released.length, 1);
  }
});

test('paste last rechecks availability after capture and before dispatch', async () => {
  for (const reason of ['pause-resume', 'changed permission', 'busy', 'changed ownership']) {
    const f = fixture();
    f.target = { app: 'Google Chrome' };
    f.enable(true);
    let attempts = 0;
    const paste = async (_target, post) => {
      attempts++;
      if (reason === 'pause-resume') {
        f.pause(true);
        f.pause(false);
      }
      if (reason === 'changed permission') f.permission = 'accessibility';
      if (reason === 'busy') f.busy = true;
      return post(() => reason !== 'changed ownership');
    };
    assert.equal(await f.insertLast('repeat', paste), false);
    assert.equal(attempts, 1);
    assert.deepEqual(f.writes, []);
    assert.equal(f.released.length, 1);
  }
});

test('paste last refuses disabled, paused, busy, untrusted and active dictation states', async () => {
  const f = fixture();
  const last = () => f.insertLast('repeat', () => assert.fail('no paste'), { pasteMode: 'smart' });
  f.enable(true, 'Fn', { insert: false });
  assert.equal(await last(), false);
  f.enable(true);
  f.pause(true);
  assert.equal(await last(), false);
  f.pause(false);
  f.busy = true;
  assert.equal(await last(), false);
  f.busy = false;
  f.permission = 'accessibility';
  assert.equal(await last(), false);
  f.permission = 'ready';
  f.down();
  f.poll(false);
  assert.equal(await last(), false);
  assert.deepEqual(f.writes, []);
  assert.equal(f.insert(f.events[0].target.id, 'current'), true);
  f.enable(false);
  assert.equal(await last(), false);
});
