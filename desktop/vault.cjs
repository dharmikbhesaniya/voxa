'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');

const MAGIC = Buffer.from('VOXA\x01');
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_FILE = MAX_BYTES + 65536 + 40;
const SECURE_BACKENDS = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']);

function available(storage) {
  try {
    if (!storage?.isEncryptionAvailable()) return false;
    // Electron's Linux basic_text backend reports encryption available but uses a hardcoded secret.
    if (process.platform === 'linux' || typeof storage.getSelectedStorageBackend === 'function') {
      const backend = storage.getSelectedStorageBackend();
      if (backend === 'basic_text' || (process.platform === 'linux' && !SECURE_BACKENDS.has(backend)))
        return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Only a fresh, per-write data key goes through the platform credential service.
// The key envelope, format and nonce are authenticated with the ciphertext.
function seal(storage, json) {
  const key = randomBytes(32);
  try {
    const wrapped = storage.encryptString(key.toString('base64'));
    const nonce = randomBytes(12);
    const size = Buffer.alloc(2);
    size.writeUInt16BE(wrapped.length);
    const header = Buffer.concat([MAGIC, size, wrapped, nonce]);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(header);
    const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    return Buffer.concat([header, cipher.getAuthTag(), encrypted]);
  } finally {
    key.fill(0);
  }
}

function open(storage, data) {
  const start = MAGIC.length + 2;
  if (!data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error();
  const end = start + data.readUInt16BE(MAGIC.length);
  if (start === end || end + 28 >= data.length) throw new Error();
  const key = Buffer.from(storage.decryptString(data.subarray(start, end)), 'base64');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(end, end + 12));
    decipher.setAAD(data.subarray(0, end + 12));
    decipher.setAuthTag(data.subarray(end + 12, end + 28));
    const json = Buffer.concat([decipher.update(data.subarray(end + 28)), decipher.final()]).toString(
      'utf8',
    );
    const value = JSON.parse(json);
    if (!isRecord(value)) throw new Error();
    return value;
  } finally {
    key.fill(0);
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function replace(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomBytes(12).toString('hex') + '.tmp';
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } finally {
    try {
      fs.unlinkSync(temp);
    } catch {
      /* already renamed or unavailable */
    }
  }
}

/** Construct once after app.whenReady(). Never switches to plaintext storage. */
function createVault(dir, safeStorage) {
  const file = path.join(dir, 'voxa.vault');
  const secure = available(safeStorage);
  let memory = '{}';
  let checked = false;
  function read() {
    if (!secure) return JSON.parse(memory);
    checked = false;
    try {
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.size > MAX_FILE || !available(safeStorage))) throw new Error();
      const result = stat ? open(safeStorage, fs.readFileSync(file)) : {};
      checked = true;
      return result;
    } catch {
      throw new Error(
        'Cannot unlock saved data. Unlock your system keyring and restart, or explicitly reset the vault to discard it.',
      );
    }
  }
  function write(value) {
    let json;
    try {
      if (!isRecord(value)) throw new Error();
      json = JSON.stringify(value);
      if (!isRecord(JSON.parse(json))) throw new Error();
    } catch {
      throw new Error('Settings and history must be a JSON object.');
    }
    if (Buffer.byteLength(json) > MAX_BYTES)
      throw new Error('Saved data exceeds 16 MiB. Remove some history or notes.');
    if (!secure) {
      memory = json;
      return;
    }
    if (!checked) read();
    try {
      if (!available(safeStorage)) throw new Error();
      replace(file, seal(safeStorage, json));
    } catch {
      checked = false;
      throw new Error('Cannot save encrypted data. Check your keyring and free disk space.');
    }
  }
  function clear() {
    memory = '{}';
    // Explicit reset must also work when the old vault can no longer be unlocked.
    try {
      fs.rmSync(file, { force: true });
      checked = true;
    } catch {
      throw new Error('Cannot remove the vault. Check folder permissions.');
    }
  }
  return Object.freeze({ secure, read, write, clear });
}

module.exports = { createVault };
