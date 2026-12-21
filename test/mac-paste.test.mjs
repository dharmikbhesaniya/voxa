import test from 'node:test';
import assert from 'node:assert/strict';
import { createMacAccess } from '../desktop/mac-access.cjs';
import { pasteMacWithRestore, cancelMacPaste } from '../desktop/mac-paste.cjs';

// Model the AppKit selectors the real bridge uses. Never touch the test
// runner's clipboard, request accessibility permissions, or send keystrokes.
const plain = 'public.utf8-plain-text';
const concealed = 'org.nspasteboard.ConcealedType';
const original = () => [
  {
    [plain]: Buffer.from('example'),
    [concealed]: Buffer.alloc(0),
    'org.nspasteboard.source': Buffer.from([255, 0]),
  },
  { 'public.png': Buffer.from([128, 1, 2, 3]) },
];
function fixture(items = original()) {
  const s = { items, cc: 0, writes: 0, posts: 0, clears: 0, reads: 0, refs: new Set() };
  s.copy = () => {
    s.items = [{ [plain]: Buffer.from('new copy') }];
    s.cc++;
  };
  function send(obj, selector, a, b) {
    switch (selector) {
      case 'generalPasteboard':
        return s;
      case 'changeCount':
        return s.cc;
      case 'pasteboardItems':
        s.reads++;
        return s.items;
      case 'alloc':
        return obj === 'NSMutableArray' ? [] : {};
      case 'init':
        s.refs.add(obj);
        return obj;
      case 'release':
        s.refs.delete(obj);
        break;
      case 'array':
        return [];
      case 'addObject:':
        obj.push(a);
        break;
      case 'objectAtIndex:':
        return obj[a];
      case 'count':
      case 'length':
        return obj.length;
      case 'types':
        return Object.keys(obj);
      case 'dataForType:':
        return obj[a];
      case 'setString:forType:':
      case 'setData:forType:':
        if (s.unsupported === String(b)) return false;
        obj[b] = a;
        return true;
      case 'clearContents':
        s.clears++;
        s.items = [];
        return ++s.cc;
      case 'writeObjects:':
        if (++s.writes === 1 && s.rejectTransient) return false;
        s.items = a;
        s.cc++;
        if (s.copyOnWrite) s.copy();
        return true;
      case 'stringForType:':
        return s.items[0]?.[a];
      default:
        throw Error('Unexpected selector ' + selector);
    }
  }
  const api = {
    objc_getClass: (name) => name,
    sel_registerName: (name) => name,
    objc_msgSend: send,
    CFStringCreateWithCharacters: (_alloc, text) => ({ text, toString: () => text }),
    CFStringGetTypeID: () => 1,
    CFGetTypeID: (value) => (typeof value === 'string' ? 1 : 2),
    CFEqual: (a, b) => a.text === b.text,
    AXUIElementCreateSystemWide: () => ({}),
  };
  const bridge = createMacAccess({
    load: () => ({ func: (signature) => api[signature.match(/(\w+)\(/)[1]] || (() => 0) }),
  });
  const controller = { pasteboard: () => bridge };
  s.cancel = () => cancelMacPaste(controller);
  s.paste = (
    options = {},
    post = () => {
      s.posts++;
      return true;
    },
  ) => pasteMacWithRestore(controller, 'dictation', post, { wait: async () => {}, ...options });
  s.close = () => {
    bridge.close();
    assert.equal(s.refs.size, 0, 'release native snapshot and all items');
  };
  return s;
}

test('native paste preserves every raw item, including concealed and empty metadata', async () => {
  const s = fixture();
  let staged;
  assert.equal(
    await s.paste({}, (current) => {
      if (current()) staged = s.items[0];
      return true;
    }),
    true,
  );
  assert.equal(staged[plain].text, 'dictation');
  assert.equal(staged[concealed].text, '');
  assert.deepEqual(s.items, original());
  assert.equal(s.clears, 2);
  s.close();
});

test('unavailable, oversize or incomplete snapshots never change the clipboard', async () => {
  for (const items of [
    null,
    Array(33).fill({}),
    [{}],
    [{ [plain]: null }],
    [{ [plain]: { length: 16 * 1024 * 1024 + 1 } }],
    [{ [plain]: Buffer.alloc(0) }, null],
  ]) {
    const s = fixture(items);
    assert.equal(await s.paste(), false);
    assert.equal(s.clears, 0);
    assert.equal(s.posts, 0);
    s.close();
  }
  for (const type of [concealed, 'org.nspasteboard.TransientType']) {
    const s = fixture();
    s.unsupported = type;
    assert.equal(await s.paste(), false);
    assert.equal(s.clears, 0);
    assert.equal(s.posts, 0);
    s.close();
  }
});

test('an empty board restores to empty and opting out reads no prior clipboard items', async () => {
  const s = fixture([]);
  assert.equal(await s.paste(), true);
  assert.deepEqual(s.items, []);
  s.close();
  const off = fixture();
  assert.equal(await off.paste({ restore: false }), true);
  assert.equal(off.reads, 0);
  assert.equal(off.items[0][plain].text, 'dictation');
  off.close();
});

test('a failed temporary write rolls back, without a plain text retry', async () => {
  const s = fixture();
  s.rejectTransient = true;
  assert.equal(await s.paste(), false);
  assert.deepEqual(s.items, original());
  assert.equal(s.posts, 0);
  s.close();
});

test('a copy during the write, before posting or during restore wins the race', async () => {
  for (const when of ['write', 'before', 'after']) {
    const s = fixture();
    s.copyOnWrite = when === 'write';
    const result = await s.paste({
      wait: async (ms) => {
        if ((when === 'before' && ms === 60) || (when === 'after' && ms === 350)) s.copy();
      },
    });
    assert.equal(result, when === 'after');
    assert.equal(s.posts, when === 'after' ? 1 : 0);
    assert.equal(s.items[0][plain].toString(), 'new copy');
    s.close();
  }
});

test('paste is serialized and cancellation before dispatch restores the prior clipboard', async () => {
  const s = fixture();
  let allowed = true,
    second;
  assert.equal(
    await s.paste({
      mayPaste: () => allowed,
      wait: async () => {
        second = await s.paste();
        allowed = false;
      },
    }),
    false,
  );
  assert.equal(second, false);
  assert.equal(s.posts, 0);
  assert.deepEqual(s.items, original());
  s.close();
});

test('quit restores synchronously, skips stale dispatch, and respects a newer copy', async () => {
  for (const copied of [false, true]) {
    const s = fixture();
    const pending = s.paste();
    if (copied) s.copy();
    s.cancel();
    if (copied) assert.equal(s.items[0][plain].toString(), 'new copy');
    else assert.deepEqual(s.items, original());
    assert.equal(s.refs.size, 0);
    assert.equal(await pending, false);
    assert.equal(s.posts, 0);
    s.close();
  }
});
