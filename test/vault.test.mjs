import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVault } from '../desktop/vault.cjs';

function setup(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'voxa-vault-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Stand in for the platform service. It should only see random data keys.
  const keys = new Map();
  const storage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString(key) {
      assert.equal(Buffer.from(key, 'base64').length, 32);
      const id = String(keys.size);
      keys.set(id, key);
      return Buffer.from(id);
    },
    decryptString(id) {
      return keys.get(id.toString());
    },
  };
  return { dir, storage, file: join(dir, 'voxa.vault') };
}

test('records and snippets survive restart in one private encrypted file', (t) => {
  const { dir, storage, file } = setup(t);
  const data = { history: [{ text: 'private meeting' }], snippets: [{ from: 'address', to: 'मेरा घर' }] };
  const v = createVault(dir, storage);
  assert.equal(v.secure, true);
  assert.deepEqual(v.read(), {});
  v.write(data);
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.includes('private meeting'), false);
  assert.equal(bytes.includes('मेरा घर'), false);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);
  v.write(data);
  assert.notDeepEqual(fs.readFileSync(file), bytes);
  assert.deepEqual(fs.readdirSync(dir), ['voxa.vault']);
  assert.deepEqual(createVault(dir, storage).read(), data);
  v.clear();
  v.clear();
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(v.read(), {});
});

test('no keyring and Linux basic_text stay strictly in memory, with no mutable aliases', (t) => {
  const { dir, storage } = setup(t);
  for (const service of [
    undefined,
    { ...storage, isEncryptionAvailable: () => false },
    { ...storage, getSelectedStorageBackend: () => 'basic_text' },
  ]) {
    const v = createVault(dir, service);
    assert.equal(v.secure, false);
    const data = { history: ['remember me'] };
    v.write(data);
    data.history.length = 0;
    v.read().history.length = 0;
    assert.deepEqual(v.read(), { history: ['remember me'] });
    assert.deepEqual(createVault(dir, service).read(), {});
    assert.deepEqual(fs.readdirSync(dir), []);
    v.clear();
    assert.deepEqual(v.read(), {});
  }
});

test('corruption cannot silently reset saved history', (t) => {
  const { dir, storage, file } = setup(t);
  createVault(dir, storage).write({ text: 'history' });
  const bytes = fs.readFileSync(file);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(file, bytes);
  const fresh = createVault(dir, storage);
  assert.throws(() => fresh.read(), /unlock/);
  assert.throws(() => fresh.write({}), /unlock/);
  assert.deepEqual(fs.readFileSync(file), bytes);
  fresh.clear();
  fresh.write({ text: 'restart' });
  assert.deepEqual(fresh.read(), { text: 'restart' });
});

test('keyring failure and invalid input preserve previous bytes', (t) => {
  const { dir, storage, file } = setup(t);
  const v = createVault(dir, storage);
  v.write({ text: 'private' });
  const before = fs.readFileSync(file);
  assert.throws(() => v.write(null), /object/);
  assert.throws(() => v.write({ x: 'a'.repeat(16 * 1024 * 1024) }), /16 MiB/);
  storage.encryptString = () => {
    throw Error('sensitive keyring message');
  };
  assert.throws(() => v.write({ text: 'changed' }), /Cannot save encrypted/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(v.read(), { text: 'private' });
});

test('failed atomic rename cleans up and keeps the old vault', (t) => {
  const { dir, storage } = setup(t);
  const v = createVault(dir, storage);
  v.write({ x: 1 });
  t.mock.method(fs, 'renameSync', () => {
    throw new Error();
  });
  assert.throws(() => v.write({ x: 2 }), /Cannot save encrypted/);
  assert.deepEqual(v.read(), { x: 1 });
  assert.deepEqual(fs.readdirSync(dir), ['voxa.vault']);
});
