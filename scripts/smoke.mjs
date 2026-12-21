// Integration test for a development checkout OR an uninstalled test package.
// Uses a disposable user profile, fake microphone, and no remote test service.
import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtemp, rm, cp, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import binary from 'electron';
import { readWav } from './benchmark.mjs';
import { parseArgs } from 'node:util';

const {
  values: { executable, cache, wav, expect, screenshot },
} = parseArgs({
  options: {
    executable: { type: 'string' },
    cache: { type: 'string' },
    wav: { type: 'string' },
    expect: { type: 'string' },
    screenshot: { type: 'string' },
  },
});
if (wav && !cache) throw new Error('Supply --cache with a complete Base cache directory to test audio.');
const profile = await mkdtemp(join(tmpdir(), 'voxa-smoke-'));
let app;
try {
  if (cache) await cp(resolve(cache, 'base'), join(profile, 'models/base'), { recursive: true });
  const flags = [
    '--user-data-dir=' + profile,
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--use-mock-keychain',
  ];
  if (wav) flags.push('--use-file-for-fake-audio-capture=' + resolve(wav));
  app = await electron.launch({
    executablePath: executable ? resolve(executable) : binary,
    args: executable ? flags : ['.', ...flags],
    timeout: 25000,
  });
  const page =
    app.windows().find((p) => p.url().endsWith('/index.html')) ||
    (await app.waitForEvent('window', {
      predicate: async (p) => {
        try {
          await p.waitForURL('**/index.html', { timeout: 5000 });
          return true;
        } catch {
          return false;
        }
      },
      timeout: 15000,
    }));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const id = (name) => page.locator('#' + name);
  const nav = (name) => page.locator('[data-page="' + name + '"]').click();
  const ready = cache ? 'Ready to dictate' : 'Download Whisper Base';
  await page.getByText(ready, { exact: true }).waitFor({ timeout: 35000 });
  console.log('Loaded Electron window and model state');
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.voxa.transcribe), 'function');
  assert.equal(await id('language').locator('option').count(), 100);
  if (screenshot) await page.screenshot({ path: resolve(screenshot) });
  await id('text').fill('coffee at 2, actually 3');
  await id('edit').click();
  await page.locator('#modal .primary').click();
  await page.waitForFunction(() => document.getElementById('text').value === 'Coffee at 3.', null, {
    timeout: 3000,
  });
  assert.equal(await id('text').inputValue(), 'Coffee at 3.');
  await id('undo').click();
  assert.equal(await id('text').inputValue(), 'coffee at 2, actually 3');
  await id('note').click();
  await nav('notes');
  await page.locator('.lib-entry').waitFor();
  await nav('meetings');
  const startMeeting = page.getByRole('button', { name: 'Start meeting notes' });
  await startMeeting.waitFor();
  if (cache) {
    await id('meeting-mode').selectOption('in-person', { force: true });
    await startMeeting.click();
    await page.getByRole('button', { name: 'Stop & summarize' }).waitFor({ timeout: 10000 });
    await page.keyboard.press('Escape');
    await startMeeting.waitFor({ timeout: 3000 });
    console.log('Mic-only meeting start and cancellation OK');
  }
  await nav('dictionary');
  await page.getByRole('button', { name: 'Add term' }).click();
  await page.getByLabel('Heard as').fill('gee hub');
  await page.getByLabel('Write as').fill('GitHub');
  await page.getByRole('button', { name: 'Save term' }).click();
  await page.getByText('GitHub', { exact: true }).waitFor();
  await nav('snippets');
  await nav('history');
  await nav('usage');
  await nav('settings');
  assert.equal(await id('setting-history').inputValue(), 'off');
  assert.equal(await id('setting-stats').isChecked(), false);
  await id('setting-history').selectOption('day');
  await id('setting-stats').check();
  await nav('home');
  await id('clear').click();
  console.log('Editing, undo, notes, dictionary, navigation and settings OK');
  if (cache) {
    await id('talk').click();
    await page.getByText('Listening…', { exact: true }).waitFor({ timeout: 8000 });
    await page.keyboard.press('Escape');
    await page.getByText(ready, { exact: true }).waitFor();
    assert.equal(await id('text').inputValue(), '');
    console.log('Fake microphone and cancellation OK');
  }
  if (wav) {
    await id('file').setInputFiles(resolve(wav));
    await page.waitForFunction(() => document.querySelector('#text').value.length > 0, null, {
      timeout: 90000,
    });
    const text = await id('text').inputValue();
    if (expect) assert.ok(text.toLowerCase().includes(expect.toLowerCase()), 'Unexpected transcript');
    await page.getByText(ready, { exact: true }).waitFor();
    await nav('history');
    assert.equal(await page.locator('.lib-entry .lib-content').textContent(), text);
    await nav('usage');
    await page.locator('.lib-bars').waitFor();
    console.log('Offline file import, history and word counts OK');
    await nav('home');
    await id('clear').click();
    await id('talk').click();
    await page.getByText('Listening…', { exact: true }).waitFor({ timeout: 8000 });
    // Capture the fixture through getUserMedia and the AudioWorklet in real time.
    const ms = readWav(await readFile(wav)).length / 16;
    await new Promise((resolve) => setTimeout(resolve, ms));
    await id('talk').click();
    await page.waitForFunction(() => document.querySelector('#text').value.length > 0, null, {
      timeout: 90000,
    });
    if (expect)
      assert.ok(
        (await id('text').inputValue()).toLowerCase().includes(expect.toLowerCase()),
        'Unexpected microphone transcript',
      );
    console.log('Microphone audio through worklet and local recognition OK');
  }
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
