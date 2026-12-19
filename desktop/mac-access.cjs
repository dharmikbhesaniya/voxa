// Main process only. Query only the selected key and modifier flags.
// No keyboard event tap, key history or pasteboard.
const FN = 1 << 23; // kCGEventFlagMaskSecondaryFn
const OPTION = 1 << 19; // kCGEventFlagMaskAlternate
const OTHER_MODIFIERS = 0x1e0000; // Shift, Control, Option, Command
// HIToolbox/Events.h virtual key codes. Some keyboards handle volume in
// firmware or expose only media events. Leave those keys to macOS.
const KEY_CODES = { RightOption: 0x3d, VolumeUp: 0x48, VolumeDown: 0x49 };
const NO_ATTRIBUTE = new Set([-25205, -25212]); // unsupported or no value
const BLOCKED =
  /^(?:Terminal|iTerm2?|Warp|Alacritty|Ghostty|kitty|WezTerm|Tabby|Hyper|Rio|loginwindow|SecurityAgent)$/i;

function createMacAccess(koffi = require('koffi')) {
  const framework = (name) => koffi.load('/System/Library/Frameworks/' + name + '.framework/' + name);
  const ax = framework('ApplicationServices');
  const cg = framework('CoreGraphics');
  const cf = framework('CoreFoundation');
  const secure = framework('Carbon').func('uint8_t IsSecureEventInputEnabled(void)');
  const pathFor = koffi
    .load('/usr/lib/libSystem.B.dylib')
    .func('int proc_pidpath(int, void *, uint32_t)');
  const trusted = ax.func('uint8_t AXIsProcessTrusted(void)');
  const newSystem = ax.func('void *AXUIElementCreateSystemWide(void)');
  const timeout = ax.func('int AXUIElementSetMessagingTimeout(void *, float)');
  const getPid = ax.func('int AXUIElementGetPid(void *, _Out_ int *)');
  const elementType = ax.func('unsigned long AXUIElementGetTypeID(void)')();
  const valueType = ax.func('unsigned long AXValueGetTypeID(void)')();
  const getRange = ax.func('uint8_t AXValueGetValue(void *, uint32_t, void *)');
  const copy = ax.func('int AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)');
  const canSet = ax.func('int AXUIElementIsAttributeSettable(void *, void *, _Out_ uint8_t *)');
  const set = ax.func('int AXUIElementSetAttributeValue(void *, void *, void *)');
  const makeString = cf.func('void *CFStringCreateWithCharacters(void *, const char16_t *, long)');
  const retain = cf.func('void *CFRetain(void *)');
  const drop = cf.func('void CFRelease(void *)');
  const equal = cf.func('uint8_t CFEqual(void *, void *)');
  const type = cf.func('unsigned long CFGetTypeID(void *)');
  const flags = cg.func('uint64_t CGEventSourceFlagsState(int)');
  const keyDown = cg.func('bool CGEventSourceKeyState(int, uint16_t)');
  const key = cg.func('void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)');
  const canPost = cg.func('bool CGPreflightPostEventAccess(void)');
  const clearFlags = cg.func('void CGEventSetFlags(void *, uint64_t)');
  const unicode = cg.func(
    'void CGEventKeyboardSetUnicodeString(void *, unsigned long, const char16_t *)',
  );
  const post = cg.func('void CGEventPostToPid(int, void *)');

  const strings = new Map();
  const targets = new Set();
  let system = newSystem();
  if (!system || timeout(system, 0.2) !== 0) {
    if (system) drop(system);
    throw new Error('Accessibility is unavailable.');
  }

  function keyState(name) {
    if (!system) return 'up';
    const state = Number(flags(0)); // kCGEventSourceStateCombinedSessionState
    if (name === 'Fn') {
      if (!(state & FN)) return 'up';
      return state & OTHER_MODIFIERS ? 'blocked' : 'down';
    }
    // kCGEventSourceStateHIDSystemState queries physical key state and does
    // not intercept, replay or change how macOS handles the volume buttons.
    if (!Object.hasOwn(KEY_CODES, name) || !keyDown(1, KEY_CODES[name])) return 'up';
    // When the top row defaults to F-keys, a volume press may include Fn.
    const allowed = name === 'RightOption' ? OPTION : FN;
    return state & ((OTHER_MODIFIERS | FN) & ~allowed) ? 'blocked' : 'down';
  }

  // Cache only API identifiers. A transcript is a separate short-lived string.
  function name(id) {
    if (!strings.has(id)) {
      const value = makeString(null, id, id.length);
      if (!value) throw new Error('Invalid accessibility attribute.');
      strings.set(id, value);
    }
    return strings.get(id);
  }

  function writable(element, id) {
    const out = [0];
    const error = canSet(element, name(id), out);
    if (NO_ATTRIBUTE.has(error)) return false;
    if (error) throw new Error('Unable to verify editability.');
    return !!out[0];
  }

  // The scope owns each +1 Copy result, including a focused element that is
  // rejected. Only a successful capture retains the element across callbacks.
  function inspect(action) {
    if (!system || !trusted() || secure()) return null;
    const refs = [];
    function get(element, id) {
      const out = [null];
      const error = copy(element, name(id), out);
      if (NO_ATTRIBUTE.has(error)) return null;
      if (error || !out[0]) throw new Error('Unable to verify focus.');
      refs.push(out[0]);
      return out[0];
    }
    try {
      const element = get(system, 'AXFocusedUIElement');
      if (!element || type(element) !== elementType) return null;
      const pid = [0];
      if (getPid(element, pid) || pid[0] <= 0 || pid[0] === process.pid) return null;
      const path = Buffer.alloc(4096);
      const length = pathFor(pid[0], path, path.length);
      if (length <= 0 || length >= path.length) return null;
      const executable = path.toString('utf8', 0, length).replace(/\0$/, '');
      const app = executable.match(/\/([^/]+)\.app\//i)?.[1] || executable.split('/').pop();
      if (!app || BLOCKED.test(app)) return null;
      const role = get(element, 'AXRole');
      const subrole = get(element, 'AXSubrole');
      if (!role || (subrole && equal(subrole, name('AXSecureTextField')))) return null;
      const direct = writable(element, 'AXSelectedText');
      const field = ['AXTextField', 'AXTextArea', 'AXComboBox'].some((id) => equal(role, name(id)));
      if (!field && !(direct && equal(role, name('AXGroup')))) return null;
      // Ask about writability without ever fetching AXValue or AXSelectedText.
      if (!direct && !writable(element, 'AXValue')) return null;
      const selected = get(element, 'AXSelectedTextRange');
      let range = null;
      if (selected) {
        range = Buffer.alloc(16); // CFRange = two signed 64-bit CFIndex values
        if (type(selected) !== valueType || !getRange(selected, 4, range)) return null;
        if (range.readBigInt64LE() < 0n || range.readBigInt64LE(8) < 0n) return null;
      }
      if (!range && (!direct || !field)) return null;
      const focused = get(system, 'AXFocusedUIElement');
      if (!focused || !equal(focused, element) || secure()) return null;
      return action({ element, pid: pid[0], app, range, direct });
    } catch {
      return null;
    } finally {
      for (const ref of refs) drop(ref);
    }
  }

  function capture() {
    return inspect((target) => {
      retain(target.element);
      targets.add(target);
      return target;
    });
  }

  // Some editors expose writable AXValue but no writable AXSelectedText.
  // Never replace the entire value. Post bounded Unicode events to that PID
  // only, without Return, Tab, a clipboard shortcut or a global event.
  function typeText(pid, text) {
    if (!canPost() || text.length > 1024 || /[\u0000-\u001f\u007f]/u.test(text)) return false;
    const chunks = [];
    let chunk = '';
    for (const { segment } of new Intl.Segmenter().segment(text)) {
      if (segment.length > 20) return false;
      if (chunk.length + segment.length > 20) {
        chunks.push(chunk);
        chunk = '';
      }
      chunk += segment;
    }
    chunks.push(chunk);
    let down, up;
    try {
      down = key(null, 0, true);
      up = key(null, 0, false);
      if (!down || !up) return false;
      for (const event of [down, up]) clearFlags(event, 0);
      for (const part of chunks) {
        for (const event of [down, up]) {
          unicode(event, part.length, part);
          post(pid, event);
        }
      }
      return true;
    } finally {
      if (down) drop(down);
      if (up) drop(up);
    }
  }

  function insert(target, text) {
    if (!targets.has(target) || typeof text !== 'string' || !text || text.includes('\0')) return false;
    return !!inspect(({ element, pid, app, range, direct }) => {
      if (pid !== target.pid || app !== target.app || !equal(element, target.element)) return false;
      if (target.range ? !range || !target.range.equals(range) : range) return false;
      if (!direct) return typeText(pid, text);
      const value = makeString(null, text, text.length);
      if (!value) return false;
      try {
        // A timeout is ambiguous. Retrying via key events could insert twice.
        return set(element, name('AXSelectedText'), value) === 0;
      } finally {
        drop(value);
      }
    });
  }

  function release(target) {
    if (targets.delete(target)) drop(target.element);
  }

  function close() {
    for (const target of targets) release(target);
    for (const value of strings.values()) drop(value);
    strings.clear();
    if (system) {
      timeout(system, 0);
      drop(system);
    }
    system = null;
  }

  return { keyState, capture, insert, release, close };
}

module.exports = { createMacAccess };
