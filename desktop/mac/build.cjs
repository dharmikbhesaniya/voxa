'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform !== 'darwin') process.exit(0);

const dir = __dirname;
const source = path.join(dir, 'loopback.swift');
const output = path.join(dir, 'voxa-loopback');

if (!fs.existsSync(source)) process.exit(0);

// Skip rebuild when output is newer than source.
try {
  if (fs.existsSync(output) && fs.statSync(output).mtimeMs >= fs.statSync(source).mtimeMs) {
    process.exit(0);
  }
} catch {
  // Rebuild below.
}

const check = spawnSync('which', ['swiftc'], { encoding: 'utf8' });
if (check.status !== 0) {
  console.warn('[voxa-mac] swiftc not found; skipping CoreAudio loopback helper build.');
  process.exit(0);
}

const res = spawnSync(
  'swiftc',
  ['-O', '-target', 'arm64-apple-macosx14.2', '-framework', 'CoreAudio', '-framework', 'AVFoundation', '-framework', 'Foundation', source, '-o', output],
  { stdio: 'inherit' },
);
if (res.status !== 0) {
  console.warn('[voxa-mac] Failed to compile voxa-loopback helper (mic-only meeting mode still works).');
  process.exit(0);
}
fs.chmodSync(output, 0o755);
