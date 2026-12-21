import test from 'node:test';
import assert from 'node:assert/strict';
import { createMacAccess } from '../desktop/mac-access.cjs';

// This exercises the adapter without querying the test runner's focused app,
// posting events, requesting accessibility permission or loading macOS APIs.
function fixture() {
  const state = {
    pid: 501234,
    path: '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
    focused: 'edit',
    role: 'AXTextArea',
    range: [12, 0],
    trusted: true,
    direct: true,
    writable: true,
    post: true,
    writes: [],
    keys: [],
    reads: [],
    flags: 0,
    keyQueries: [],
  };
  let refs = 0;
  const own = (value) => {
    refs++;
    return value;
  };
  const api = {
    AXIsProcessTrusted: () => state.trusted,
    IsSecureEventInputEnabled: () => state.secure,
    AXUIElementCreateSystemWide: () => own('system'),
    AXUIElementSetMessagingTimeout: () => 0,
    AXUIElementGetTypeID: () => 'element',
    AXValueGetTypeID: () => 'range',
    CFGetTypeID: (value) => (Array.isArray(value) ? 'range' : 'element'),
    AXUIElementGetPid(_el, pid) {
      pid[0] = state.pid;
      return 0;
    },
    proc_pidpath(_pid, buf) {
      return buf.write(state.path);
    },
    CFStringCreateWithCharacters(_alloc, value, length) {
      assert.equal(length, value.length);
      return own(value);
    },
    AXUIElementCopyAttributeValue(_el, id, out) {
      state.reads.push(id);
      const value = {
        AXFocusedUIElement: state.focused,
        AXRole: state.role,
        AXSubrole: state.subrole,
        AXSelectedTextRange: state.range,
      }[id];
      if (state.fail === id) return -25204;
      if (!value) return -25205;
      out[0] = own(value);
      return 0;
    },
    AXUIElementIsAttributeSettable(_el, id, out) {
      out[0] = Number(id === 'AXSelectedText' ? state.direct : state.writable);
      return 0;
    },
    AXValueGetValue(value, type, buf) {
      assert.equal(type, 4);
      value.forEach((n, i) => buf.writeBigInt64LE(BigInt(n), i * 8));
      return 1;
    },
    AXUIElementSetAttributeValue(el, id, value) {
      state.writes.push({ el, id, value });
      return state.error ?? 0;
    },
    CFRetain: own,
    CFRelease: () => refs--,
    CFEqual: (a, b) => a === b,
    CGEventSourceFlagsState: (mode) => {
      assert.equal(mode, 0);
      return state.flags;
    },
    CGEventSourceKeyState: (mode, code) => {
      assert.equal(mode, 1);
      state.keyQueries.push(code);
      return state.physicalKey === code;
    },
    CGPreflightPostEventAccess: () => state.post,
    CGEventCreateKeyboardEvent: (_source, code, down) => own({ code, down }),
    CGEventSetFlags(ev, flags) {
      ev.flags = flags;
    },
    CGEventKeyboardSetUnicodeString(ev, length, value) {
      ev.length = length;
      ev.value = value;
    },
    CGEventPostToPid(pid, ev) {
      state.keys.push({ pid, ...ev });
    },
    CGEventPost(tap, ev) {
      state.keys.push({ tap, ...ev });
    },
  };
  const bridge = createMacAccess({
    load: () => ({
      func(signature) {
        const id = signature.match(/(\w+)\(/)[1];
        assert.ok(api[id], id);
        return api[id];
      },
    }),
  });
  function clean() {
    bridge.close();
    bridge.close();
    assert.equal(refs, 0);
    assert.ok(!state.reads.some((id) => id === 'AXSelectedText' || id === 'AXValue'));
  }
  return { state, bridge, clean };
}

test('Fn uses only the modifier flags and distinguishes chords from releases', () => {
  const { state, bridge, clean } = fixture();
  const fn = 1 << 23;
  for (const modifier of [1 << 17, 1 << 18, 1 << 19, 1 << 20]) {
    state.flags = fn | modifier;
    assert.equal(bridge.keyState('Fn'), 'blocked');
    state.flags = fn;
    assert.equal(bridge.keyState('Fn'), 'down');
    state.flags = 0;
    assert.equal(bridge.keyState('Fn'), 'up');
  }
  assert.deepEqual(state.keyQueries, []);
  clean();
});

test('FnOption requires both Fn and Option and distinguishes chords from releases', () => {
  const { state, bridge, clean } = fixture();
  const fn = 1 << 23;
  const option = 1 << 19;
  state.flags = fn;
  assert.equal(bridge.keyState('FnOption'), 'up');
  state.flags = option;
  assert.equal(bridge.keyState('FnOption'), 'up');
  state.flags = fn | option;
  assert.equal(bridge.keyState('FnOption'), 'down');
  for (const modifier of [1 << 17, 1 << 18, 1 << 20]) {
    state.flags = fn | option | modifier;
    assert.equal(bridge.keyState('FnOption'), 'blocked');
  }
  state.flags = option;
  assert.equal(bridge.keyState('FnOption'), 'up');
  state.flags = 0;
  assert.equal(bridge.keyState('FnOption'), 'up');
  assert.deepEqual(state.keyQueries, []);
  clean();
});

test('Custom shortcuts support modifier-only combos, Modifier+Key, F-keys and reject invalid input', () => {
  const { state, bridge, clean } = fixture();
  const fn = 1 << 23;
  const ctrl = 1 << 18;
  const option = 1 << 19;
  const shift = 1 << 17;
  const cmd = 1 << 20;

  // Modifier-only combo: Ctrl + Option
  const modOnly = { label: 'Ctrl + Option', modifiers: { ctrl: true, option: true }, keyCode: null };
  state.flags = ctrl;
  assert.equal(bridge.keyState('Custom', modOnly), 'up');
  state.flags = ctrl | option;
  assert.equal(bridge.keyState('Custom', modOnly), 'down');
  state.flags = ctrl | option | shift;
  assert.equal(bridge.keyState('Custom', modOnly), 'blocked');

  // Modifier + regular key: Option + Space (0x31)
  const modKey = { label: 'Option + Space', modifiers: { option: true }, keyCode: 0x31 };
  state.flags = option;
  state.physicalKey = null;
  assert.equal(bridge.keyState('Custom', modKey), 'up');
  state.physicalKey = 0x31;
  state.flags = 0;
  assert.equal(bridge.keyState('Custom', modKey), 'up');
  state.flags = option;
  assert.equal(bridge.keyState('Custom', modKey), 'down');
  state.flags = option | cmd;
  assert.equal(bridge.keyState('Custom', modKey), 'blocked');

  // F-key (F8 = 0x64) allows passive Fn flag from media-key row
  const f8 = { label: 'F8', modifiers: {}, keyCode: 0x64 };
  state.physicalKey = 0x64;
  state.flags = fn;
  assert.equal(bridge.keyState('Custom', f8), 'down');
  state.flags = fn | cmd;
  assert.equal(bridge.keyState('Custom', f8), 'blocked');

  // readModifiers exposes live flags cleanly
  state.flags = fn | option;
  assert.deepEqual(bridge.readModifiers(), {
    fn: true,
    ctrl: false,
    option: true,
    shift: false,
    cmd: false,
  });

  // Invalid custom specs fail closed
  for (const bad of [
    null,
    {},
    { modifiers: {}, keyCode: null },
    { modifiers: { ctrl: true }, keyCode: 999 },
  ]) {
    assert.equal(bridge.keyState('Custom', bad), 'up');
  }
  clean();
});

test('only query the chosen physical key, while honoring other modifiers', () => {
  const { state, bridge, clean } = fixture();
  for (const [name, code] of [
    ['RightOption', 0x3d],
    ['VolumeUp', 0x48],
    ['VolumeDown', 0x49],
  ]) {
    state.flags = name === 'RightOption' ? 1 << 19 : 0;
    state.physicalKey = 0x3a; // left Option
    assert.equal(bridge.keyState(name), 'up');
    state.physicalKey = code;
    assert.equal(bridge.keyState(name), 'down');
    state.flags |= 1 << 23;
    assert.equal(bridge.keyState(name), name === 'RightOption' ? 'blocked' : 'down');
    state.flags |= 1 << 20;
    assert.equal(bridge.keyState(name), 'blocked');
    assert.deepEqual(state.keyQueries.splice(0), [code, code, code, code]);
  }
  for (const name of ['A', '0x3d', 'constructor', '__proto__']) {
    assert.equal(bridge.keyState(name), 'up');
  }
  assert.deepEqual(state.keyQueries, []);
  assert.deepEqual(state.keys, []);
  clean();
});

test('AX insertion replaces only the selection, never touches the clipboard or reads text', () => {
  const { state, bridge, clean } = fixture();
  const target = bridge.capture();
  assert.equal(target.app, 'Visual Studio Code');
  const value = 'Hello 世界 👋🏿\nનમસ્તે';
  assert.equal(bridge.insert(target, value), true);
  assert.deepEqual(state.writes, [{ el: 'edit', id: 'AXSelectedText', value }]);
  assert.deepEqual(state.keys, []);
  bridge.release(target);
  bridge.release(target);
  assert.equal(bridge.insert(target, value), false);
  clean();
});

test('a protected, unsupported or unverified target fails closed on capture and delivery', () => {
  for (const changed of [
    { trusted: false },
    { secure: true },
    { subrole: 'AXSecureTextField' },
    { role: 'AXButton' },
    { focused: null },
    { pid: process.pid },
    { path: '/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal' },
    { path: '/Applications/iTerm.app/Contents/MacOS/iTerm2' },
    { fail: 'AXSubrole' },
    { direct: false, writable: false },
    { direct: false, range: null },
    { range: [-1, 0] },
  ]) {
    const { state, bridge, clean } = fixture();
    const target = bridge.capture();
    Object.assign(state, changed);
    assert.equal(bridge.capture(), null, JSON.stringify(changed));
    assert.equal(bridge.insert(target, 'unsafe'), false);
    assert.equal(bridge.canPasteTarget(target), false);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.keys, []);
    clean();
  }
});

test('a change of field, application, caret or selection invalidates the original destination', () => {
  for (const changed of [
    { focused: 'other' },
    { pid: 987654 },
    { range: [12, 1] },
    { range: [13, 0] },
    { range: null },
  ]) {
    const { state, bridge, clean } = fixture();
    const target = bridge.capture();
    Object.assign(state, changed);
    assert.equal(bridge.insert(target, 'wrong destination'), false);
    assert.equal(bridge.canPasteTarget(target), false);
    assert.deepEqual(state.writes, []);
    assert.deepEqual(state.keys, []);
    clean();
  }
});

test('a timed-out direct write never retries as typing or paste', () => {
  const { state, bridge, clean } = fixture();
  state.error = -25204;
  const target = bridge.capture();
  assert.equal(bridge.insert(target, 'one attempt'), false);
  assert.equal(bridge.canPasteTarget(target), false);
  assert.equal(state.writes.length, 1);
  assert.deepEqual(state.keys, []);
  clean();
});

test('paste and Return check ownership at dispatch and never switch fields', async () => {
  const { state, bridge, clean } = fixture();
  const target = bridge.capture();
  assert.equal(bridge.canPasteTarget(target), true);
  assert.equal(await bridge.postPaste(target, () => false), false);
  assert.equal(await bridge.postEnter(target, () => false), false);
  state.focused = 'another field';
  assert.equal(await bridge.postPaste(target), false);
  assert.equal(await bridge.postEnter(target), false);
  assert.deepEqual(state.keys, []);
  state.focused = 'edit';
  state.range = [18, 0];
  assert.equal(await bridge.postPaste(target), false);
  assert.equal(await bridge.postEnter(target), true);
  assert.deepEqual(
    state.keys.map((e) => [e.code, e.down]),
    [
      [36, true],
      [36, false],
    ],
  );
  clean();
});

test('Unicode fallback pairs grapheme-safe events for the same PID with no shortcut or control keys', () => {
  const { state, bridge, clean } = fixture();
  state.direct = false;
  const target = bridge.capture();
  const value = 'x'.repeat(19) + '👩🏻‍💻નમસ્તે';
  state.post = false;
  assert.equal(bridge.insert(target, value), false);
  state.post = true;
  for (const control of ['send\n', 'next\t', 'stop\0', 'x'.repeat(1025)]) {
    assert.equal(bridge.insert(target, control), false);
  }
  assert.deepEqual(state.keys, []);
  assert.equal(bridge.insert(target, value), true);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(
    state.keys,
    ['x'.repeat(19), '👩🏻‍💻નમસ્તે'].flatMap((part) =>
      [true, false].map((down) => ({
        pid: state.pid,
        code: 0,
        flags: 0,
        down,
        length: part.length,
        value: part,
      })),
    ),
  );
  clean();
});

test(
  'Koffi resolves the public macOS APIs without prompting or sending events',
  { skip: process.platform !== 'darwin' },
  () => {
    const bridge = createMacAccess();
    for (const name of ['Fn', 'FnOption', 'RightOption', 'VolumeUp', 'VolumeDown']) {
      assert.ok(['up', 'down', 'blocked'].includes(bridge.keyState(name)));
    }
    assert.equal(typeof bridge.captureAny, 'function');
    assert.equal(typeof bridge.canPasteTarget, 'function');
    assert.equal(typeof bridge.postPaste, 'function');
    assert.equal(typeof bridge.postEnter, 'function');
    assert.equal(typeof bridge.savePasteboard, 'function');
    assert.equal(typeof bridge.writeTransientText, 'function');
    assert.equal(typeof bridge.restorePasteboard, 'function');
    bridge.close();
  },
);

test('captureAny accepts Chromium editable roles, rejects buttons/password/terminals, and canPasteTarget verifies live state', async () => {
  const { state, bridge, clean } = fixture();
  state.role = 'AXGroup';
  state.direct = false;
  state.writable = false;
  state.path = '/Applications/Antigravity IDE.app/Contents/MacOS/Electron';

  // Strict capture rejects AXGroup without writable AXSelectedText
  assert.equal(bridge.capture(), null);
  // captureAny accepts AXGroup in Antigravity IDE
  const target = bridge.captureAny();
  assert.ok(target);
  assert.equal(target.app, 'Antigravity IDE');
  assert.equal(target.pasteOnly, true);
  assert.equal(bridge.canPasteTarget(target), true);

  // Changing focus to a password field fails closed
  state.subrole = 'AXSecureTextField';
  assert.equal(bridge.canPasteTarget(target), false);
  assert.equal(bridge.captureAny(), null);

  // Non-input controls are rejected by captureAny
  state.subrole = undefined;
  state.fail = 'AXSubrole';
  assert.equal(bridge.canPasteTarget(target), false);
  state.fail = undefined;
  state.focused = 'different editor';
  assert.equal(bridge.canPasteTarget(target), false);
  state.focused = 'edit';
  state.role = 'AXButton';
  assert.equal(bridge.canPasteTarget(target), false);
  assert.equal(bridge.captureAny(), null);

  // Terminals remain blocked
  state.role = 'AXTextArea';
  state.path = '/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal';
  assert.equal(bridge.captureAny(), null);

  // Release drops reference cleanly
  bridge.release(target);
  assert.equal(bridge.canPasteTarget(target), false);
  clean();
});
