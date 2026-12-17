import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShortcut } from '../src/shortcut.mjs';

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const events = [];
  const keys = createShortcut(
    {
      start: () => events.push('start'),
      stop: () => events.push('stop'),
      cancel: () => events.push('cancel'),
    },
    { now: Date.now, setTimeout, clearTimeout },
  );
  return { keys, events, advance: (ms) => t.mock.timers.tick(ms) };
}

test('hold starts immediately, ignores repeat and stops once at 260 ms', (t) => {
  const { keys, events, advance } = setup(t);
  keys.up();
  keys.down();
  assert.equal(keys.mode, 'held');
  assert.deepEqual(events, ['start']);
  advance(230);
  keys.down();
  advance(30);
  keys.up();
  keys.up();
  advance(500);
  assert.equal(keys.mode, 'idle');
  assert.deepEqual(events, ['start', 'stop']);
});

test('single short tap times out without committing a transcript', (t) => {
  const { keys, events, advance } = setup(t);
  keys.down();
  advance(259);
  keys.up();
  advance(389);
  assert.equal(keys.mode, 'waiting');
  advance(1);
  assert.equal(keys.mode, 'idle');
  assert.deepEqual(events, ['start', 'cancel']);
});

test('double tap locks one recording and a third press stops it', (t) => {
  const { keys, events, advance } = setup(t);
  keys.down();
  keys.up();
  advance(389);
  keys.down();
  keys.down();
  keys.up();
  advance(3000);
  assert.equal(keys.mode, 'locked');
  assert.deepEqual(events, ['start']);
  keys.down();
  keys.down();
  keys.up();
  assert.equal(keys.mode, 'idle');
  assert.deepEqual(events, ['start', 'stop']);
});

test('toggle starts and stops hands-free and can finish a pending tap', (t) => {
  const { keys, events, advance } = setup(t);
  keys.toggle();
  assert.equal(keys.mode, 'locked');
  keys.toggle();
  keys.down();
  keys.up();
  keys.toggle();
  advance(1000);
  assert.equal(keys.mode, 'idle');
  assert.deepEqual(events, ['start', 'stop', 'start', 'stop']);
});

test('cancel is idempotent and ignores held-key repeats', (t) => {
  const { keys, events, advance } = setup(t);
  keys.down();
  keys.cancel();
  keys.cancel();
  keys.down();
  keys.up();
  assert.equal(keys.mode, 'idle');
  assert.deepEqual(events, ['start', 'cancel']);
  keys.down();
  keys.up();
  keys.cancel();
  keys.toggle();
  advance(1000);
  assert.equal(keys.mode, 'locked');
  keys.cancel();
  assert.deepEqual(events, ['start', 'cancel', 'start', 'cancel', 'start', 'cancel']);
});

test('reset clears timers and physical key state without invoking callbacks', (t) => {
  const { keys, events, advance } = setup(t);
  keys.down();
  keys.up();
  keys.reset();
  keys.down();
  keys.reset();
  keys.down();
  advance(900);
  assert.equal(keys.mode, 'held');
  assert.deepEqual(events, ['start', 'start', 'start']);
});

test('a late timer cannot turn a new gesture into a double tap', (t) => {
  const { keys, events, advance } = setup(t);
  keys.down();
  keys.up();
  t.mock.timers.setTime(450);
  keys.down();
  advance(300);
  assert.equal(keys.mode, 'held');
  keys.up();
  assert.deepEqual(events, ['start', 'cancel', 'start', 'stop']);
});
