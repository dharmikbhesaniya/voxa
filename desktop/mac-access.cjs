// Main process only. Query only the selected key and modifier flags.
// No keyboard event tap, key history or pasteboard.
const FN = 1 << 23; // kCGEventFlagMaskSecondaryFn
const OPTION = 1 << 19; // kCGEventFlagMaskAlternate
const OTHER_MODIFIERS = 0x1e0000; // Shift, Control, Option, Command
const MOD_FLAGS = {
  fn: FN,
  ctrl: 1 << 18, // kCGEventFlagMaskControl
  option: OPTION,
  shift: 1 << 17, // kCGEventFlagMaskShift
  cmd: 1 << 20, // kCGEventFlagMaskCommand
};
const FKEY_CODES = new Set([
  0x40, 0x4f, 0x50, 0x5a, 0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x67, 0x69, 0x6a, 0x6b, 0x6d, 0x6f, 0x71,
  0x76, 0x78, 0x7a,
]);
// HIToolbox/Events.h virtual key codes. Some keyboards handle volume in
// firmware or expose only media events. Leave those keys to macOS.
const KEY_CODES = { RightOption: 0x3d, VolumeUp: 0x48, VolumeDown: 0x49 };
const CMD_FLAG = 1 << 20;
const KEY_V = 0x09; // kVK_ANSI_V
const KEY_RETURN = 0x24; // kVK_Return
const PASTE_ROLES = [
  'AXTextField',
  'AXTextArea',
  'AXComboBox',
  'AXSearchField',
  'AXGroup',
  'AXWebArea',
  'AXScrollArea',
  'AXLayoutArea',
];
const CHROMIUM_APP_RE =
  /^(?:electron|antigravity|visual studio code|code|cursor|google chrome|arc|brave browser|microsoft edge|slack|discord|notion|obsidian|figma|linear)/i;

function normalizeCustom(custom) {
  if (!custom || typeof custom !== 'object' || !custom.modifiers || typeof custom.modifiers !== 'object')
    return null;
  let required = 0;
  for (const [id, bit] of Object.entries(MOD_FLAGS)) {
    if (custom.modifiers[id] === true) required |= bit;
  }
  const keyCode =
    custom.keyCode === null || custom.keyCode === undefined
      ? null
      : Number.isInteger(custom.keyCode) && custom.keyCode >= 0 && custom.keyCode <= 127
        ? custom.keyCode
        : -1;
  if (keyCode === -1 || (required === 0 && keyCode === null)) return null;
  let disallowed = (OTHER_MODIFIERS | FN) & ~required;
  // On MacBooks defaulting the top row to media keys, pressing an F-key may set Fn.
  if (keyCode !== null && FKEY_CODES.has(keyCode) && custom.modifiers.fn !== true) disallowed &= ~FN;
  return { required, disallowed, keyCode };
}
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
  let postGlobal, sourceCreate, cfTrue, objcApi, newAppFn;
  function getPostGlobal() {
    if (postGlobal === undefined) {
      try {
        postGlobal = cg.func('void CGEventPost(uint32_t, void *)');
      } catch {
        postGlobal = null;
      }
    }
    return postGlobal;
  }
  function getSourceCreate() {
    if (sourceCreate === undefined) {
      try {
        sourceCreate = cg.func('void *CGEventSourceCreate(int)');
      } catch {
        sourceCreate = null;
      }
    }
    return sourceCreate;
  }
  function getCFTrue() {
    if (cfTrue === undefined) {
      try {
        const dataCreate = cf.func('void *CFDataCreate(void *, const uint8_t *, long)');
        const plist = cf.func(
          'void *CFPropertyListCreateWithData(void *, void *, unsigned long, void *, void *)',
        );
        const xml = Buffer.from('<true/>');
        const data = dataCreate(null, xml, xml.length);
        if (data) {
          cfTrue = plist(null, data, 0, null, null) || null;
          drop(data);
        } else cfTrue = null;
      } catch {
        cfTrue = null;
      }
    }
    return cfTrue;
  }
  function wakeManualAX(appEl) {
    const val = getCFTrue();
    if (!val || !appEl) return;
    try {
      set(appEl, name('AXManualAccessibility'), val);
    } catch {
      // Ignore apps that do not expose AXManualAccessibility.
    }
  }
  function appNameForPid(pid) {
    const path = Buffer.alloc(4096);
    const length = pathFor(pid, path, path.length);
    if (length <= 0 || length >= path.length) return '';
    const executable = path.toString('utf8', 0, length).replace(/\0$/, '');
    return executable.match(/\/([^/]+)\.app\//i)?.[1] || executable.split('/').pop() || '';
  }
  function getNewApp() {
    if (newAppFn === undefined) {
      try {
        newAppFn = ax.func('void *AXUIElementCreateApplication(int)');
      } catch {
        newAppFn = null;
      }
    }
    return newAppFn;
  }
  function getPostGlobal() {
    if (postGlobal === undefined) {
      try {
        postGlobal = cg.func('void CGEventPost(uint32_t, void *)');
      } catch {
        postGlobal = null;
      }
    }
    return postGlobal;
  }
  function frontmostPid() {
    try {
      if (!objcApi) {
        koffi.load('/System/Library/Frameworks/AppKit.framework/AppKit');
        const objc = koffi.load('/usr/lib/libobjc.A.dylib');
        const getClass = objc.func('void *objc_getClass(const char *)');
        const sel = objc.func('void *sel_registerName(const char *)');
        const msgPtr = objc.func('void *objc_msgSend(void *, void *)');
        const msgInt = objc.func('int objc_msgSend(void *, void *)');
        objcApi = {
          ws: getClass('NSWorkspace'),
          shared: sel('sharedWorkspace'),
          front: sel('frontmostApplication'),
          pid: sel('processIdentifier'),
          msgPtr,
          msgInt,
        };
      }
      const ws = objcApi.msgPtr(objcApi.ws, objcApi.shared);
      const app = ws ? objcApi.msgPtr(ws, objcApi.front) : null;
      return app ? objcApi.msgInt(app, objcApi.pid) : 0;
    } catch {
      return 0;
    }
  }

  const strings = new Map();
  const targets = new Set();
  let system = newSystem();
  if (!system || timeout(system, 0.2) !== 0) {
    if (system) drop(system);
    throw new Error('Accessibility is unavailable.');
  }

  function readModifiers() {
    if (!system) return { fn: false, ctrl: false, option: false, shift: false, cmd: false };
    const state = Number(flags(0));
    return {
      fn: !!(state & MOD_FLAGS.fn),
      ctrl: !!(state & MOD_FLAGS.ctrl),
      option: !!(state & MOD_FLAGS.option),
      shift: !!(state & MOD_FLAGS.shift),
      cmd: !!(state & MOD_FLAGS.cmd),
    };
  }

  function keyState(name, custom) {
    if (!system) return 'up';
    const state = Number(flags(0)); // kCGEventSourceStateCombinedSessionState
    if (name === 'Fn') {
      if (!(state & FN)) return 'up';
      return state & OTHER_MODIFIERS ? 'blocked' : 'down';
    }
    if (name === 'FnOption') {
      if (!(state & FN) || !(state & OPTION)) return 'up';
      return state & (OTHER_MODIFIERS & ~OPTION) ? 'blocked' : 'down';
    }
    if (name === 'Custom') {
      const spec = normalizeCustom(custom);
      if (!spec) return 'up';
      if (spec.keyCode !== null && !keyDown(1, spec.keyCode)) return 'up';
      if ((state & spec.required) !== spec.required) return 'up';
      return state & spec.disallowed ? 'blocked' : 'down';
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

  function focusedElement(refs, allowManualWake = false) {
    const out = [null];
    const err = copy(system, name('AXFocusedUIElement'), out);
    if (!err && out[0]) {
      refs.push(out[0]);
      return out[0];
    }
    const fpid = frontmostPid();
    if (!fpid || fpid === process.pid) return null;
    const createApp = getNewApp();
    if (!createApp) return null;
    const appEl = createApp(fpid);
    if (!appEl) return null;
    refs.push(appEl);
    timeout(appEl, 0.25);
    if (allowManualWake) wakeManualAX(appEl);
    const appOut = [null];
    const appErr = copy(appEl, name('AXFocusedUIElement'), appOut);
    if (!appErr && appOut[0]) {
      refs.push(appOut[0]);
      return appOut[0];
    }
    return null;
  }

  function captureAny() {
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
      const fpid = frontmostPid();
      const fApp = fpid && fpid !== process.pid ? appNameForPid(fpid) : '';
      const isChromium = !!fApp && CHROMIUM_APP_RE.test(fApp);
      const element = focusedElement(refs, isChromium);
      if (!element || type(element) !== elementType) {
        // Electron/Chromium editors (e.g. Antigravity IDE, VS Code) can temporarily
        // return kAXErrorNoValue (-25212) while waking AXManualAccessibility.
        if (fpid && fpid !== process.pid && fApp && !BLOCKED.test(fApp) && isChromium) {
          const createApp = getNewApp();
          const appEl = createApp ? createApp(fpid) : null;
          if (!appEl) return null;
          timeout(appEl, 0.25);
          const target = {
            element: appEl,
            pid: fpid,
            app: fApp,
            range: null,
            direct: false,
            pasteOnly: true,
            axFallback: true,
          };
          targets.add(target);
          return target;
        }
        return null;
      }
      const pid = [0];
      if (getPid(element, pid) || pid[0] <= 0 || pid[0] === process.pid) return null;
      const app = appNameForPid(pid[0]);
      if (!app || BLOCKED.test(app)) return null;
      const role = get(element, 'AXRole');
      const subrole = get(element, 'AXSubrole');
      if (!role || (subrole && equal(subrole, name('AXSecureTextField')))) return null;
      if (!PASTE_ROLES.some((id) => equal(role, name(id)))) {
        console.log('[voxa-insert] captureAny rejected non-input role in', app);
        return null;
      }
      const target = { element, pid: pid[0], app, range: null, direct: false, pasteOnly: true };
      retain(target.element);
      targets.add(target);
      return target;
    } catch {
      return null;
    } finally {
      for (const ref of refs) drop(ref);
    }
  }

  function canPasteTarget(target) {
    if (!targets.has(target) || !system || !trusted() || secure() || !canPost()) return false;
    const fpid = frontmostPid();
    if (fpid && fpid !== target.pid) {
      console.log('[voxa-insert] frontmost pid changed:', target.pid, '->', fpid);
      return false;
    }
    const refs = [];
    try {
      const element = focusedElement(refs, !!target.axFallback);
      if (!element || type(element) !== elementType) return !!target.axFallback && !secure();
      const pid = [0];
      if (getPid(element, pid) || pid[0] !== target.pid) return false;
      const out = [null];
      const err = copy(element, name('AXSubrole'), out);
      if (!err && out[0]) {
        refs.push(out[0]);
        if (equal(out[0], name('AXSecureTextField'))) return false;
      }
      return !secure();
    } catch {
      return !!target.axFallback && !secure();
    } finally {
      for (const ref of refs) drop(ref);
    }
  }

  async function postPaste(target) {
    const emit = getPostGlobal();
    if (!emit || !canPasteTarget(target)) return false;
    const makeSrc = getSourceCreate();
    const src = makeSrc ? makeSrc(0) : null; // kCGEventSourceStateCombinedSessionState
    let down, up;
    try {
      down = key(src, KEY_V, true);
      up = key(src, KEY_V, false);
      if (!down || !up) return false;
      clearFlags(down, CMD_FLAG);
      clearFlags(up, CMD_FLAG);
      emit(1, down); // kCGAnnotatedSessionEventTap
      await new Promise((r) => setTimeout(r, 18));
      emit(1, up);
      return true;
    } finally {
      if (down) drop(down);
      if (up) drop(up);
      if (src) drop(src);
    }
  }

  async function postEnter(target) {
    const emit = getPostGlobal();
    if (!emit || !canPasteTarget(target)) return false;
    const makeSrc = getSourceCreate();
    const src = makeSrc ? makeSrc(0) : null;
    let down, up;
    try {
      down = key(src, KEY_RETURN, true);
      up = key(src, KEY_RETURN, false);
      if (!down || !up) return false;
      clearFlags(down, 0);
      clearFlags(up, 0);
      emit(1, down); // kCGAnnotatedSessionEventTap
      await new Promise((r) => setTimeout(r, 18));
      emit(1, up);
      return true;
    } finally {
      if (down) drop(down);
      if (up) drop(up);
      if (src) drop(src);
    }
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
    if (cfTrue) {
      drop(cfTrue);
      cfTrue = null;
    }
    if (system) {
      timeout(system, 0);
      drop(system);
    }
    system = null;
  }

  return {
    keyState,
    readModifiers,
    capture,
    captureAny,
    canPasteTarget,
    postPaste,
    postEnter,
    insert,
    release,
    close,
  };
}

module.exports = { createMacAccess, normalizeCustom };
