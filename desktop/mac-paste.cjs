'use strict';

const { setTimeout: sleep } = require('node:timers/promises');
const pending = new WeakMap();

// App shutdown may finish before a pending clipboard timer can fire.
function cancelMacPaste(dictation) {
  pending.get(dictation)?.();
}
const count = (value) => Number.isSafeInteger(value) && value >= 0;

// Keep one stable adapter for the entire transaction, even if dictation is
// disabled during the delay. Never replace an unknown clipboard with plain text.
async function pasteMacWithRestore(
  dictation,
  text,
  post,
  {
    restore = true,
    delay = 350,
    pressEnter = false,
    sendEnter,
    mayPaste = () => true,
    wait = sleep,
  } = {},
) {
  if (!dictation || pending.has(dictation) || typeof text !== 'string' || !text.trim()) return false;
  let board, snapshot, owner;
  function finish() {
    if (pending.get(dictation) !== finish) return;
    pending.delete(dictation);
    try {
      if (snapshot && count(owner) && board.pasteboardChangeCount() === owner)
        board.restorePasteboard(snapshot, owner);
    } finally {
      snapshot?.dispose();
    }
  }
  pending.set(dictation, finish);
  try {
    if (!mayPaste()) return false;
    board = dictation.pasteboard();
    if (!board) return false;
    const previous = restore ? (snapshot = board.savePasteboard())?.cc : board.pasteboardChangeCount();
    if (!count(previous) || snapshot?.skipped || (restore && !snapshot.items) || !mayPaste())
      return false;
    owner = board.writeTransientText(text, previous, snapshot);
    if (!count(owner)) return false;

    // Recheck immediately before the native event as well as before the AX
    // focus check, which can block while the user copies something else.
    const current = () =>
      pending.get(dictation) === finish && mayPaste() && board.pasteboardChangeCount() === owner;
    await wait(60);
    if (!current() || (await post(current)) !== true) return false;
    if (pressEnter && sendEnter && current()) {
      await sendEnter(current);
      if (restore) await wait(Math.max(80, delay - 90));
    } else {
      await wait(restore ? delay : 80);
    }
    return true;
  } catch {
    return false;
  } finally {
    finish();
  }
}

module.exports = { pasteMacWithRestore, cancelMacPaste };
