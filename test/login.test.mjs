import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogin } from '../desktop/login.cjs';

function fixture(platform, path, packaged = true) {
  const state = { openAtLogin: false };
  const writes = [];
  const reads = [];
  const login = createLogin(
    {
      isPackaged: packaged,
      getLoginItemSettings(options) {
        reads.push(options);
        return state;
      },
      setLoginItemSettings(options) {
        writes.push(options);
        state.openAtLogin = options.openAtLogin;
      },
    },
    platform,
    path,
  );
  return { state, writes, reads, login };
}

test('Windows login item uses a fixed argument and the same executable for lookup and removal', () => {
  const path = 'C:\\Apps\\Voxa Local\\Voxa Local.exe';
  const { login, writes, reads, state } = fixture('win32', path);
  assert.equal(login.automatic([path]), false);
  assert.equal(login.automatic([path, '--voxa-login']), true);
  assert.equal(login.read().enabled, false);
  assert.equal(writes.length, 0);
  assert.equal(login.set(true).enabled, true);
  state.executableWillLaunchAtLogin = false;
  assert.equal(login.read().enabled, false);
  assert.match(login.read().message, /Windows disabled/);
  assert.equal(login.set(false).enabled, false);
  for (const read of reads) assert.deepEqual(read, { path, args: ['--voxa-login'] });
  assert.deepEqual(
    writes,
    [true, false].map((openAtLogin) => ({
      path,
      args: ['--voxa-login'],
      name: 'Voxa Local',
      openAtLogin,
    })),
  );
});

test('Mac login uses OS registration and distinguishes a launch from an ordinary open', () => {
  const { login, writes, state } = fixture(
    'darwin',
    '/Applications/Voxa Local.app/Contents/MacOS/Voxa Local',
  );
  assert.equal(login.set(true).enabled, true);
  assert.equal(login.automatic(['--voxa-login']), false);
  state.wasOpenedAtLogin = true;
  assert.equal(login.automatic(), true);
  state.status = 'requires-approval';
  assert.equal(login.read().enabled, false);
  assert.equal(login.read().pending, true);
  delete state.status;
  login.set(false);
  assert.deepEqual(writes, [{ openAtLogin: true }, { openAtLogin: false }]);
});

test('development, translocated and unsupported apps cannot register login items', () => {
  for (const { login, writes } of [
    fixture('darwin', '/AppTranslocation/tmp/Voxa.app'),
    fixture('win32', 'electron.exe', false),
    fixture('linux', 'voxa'),
  ]) {
    assert.equal(login.read().available, false);
    assert.equal(login.automatic(['--voxa-login']), false);
    assert.throws(() => login.set(true));
    assert.deepEqual(writes, []);
  }
  const { login, writes } = fixture('win32', 'Voxa.exe');
  assert.throws(() => login.set('true'));
  assert.deepEqual(writes, []);
});
