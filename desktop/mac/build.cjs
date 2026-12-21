'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform !== 'darwin') process.exit(0);

const source = path.join(__dirname, 'loopback.swift');
const output = path.join(__dirname, 'voxa-loopback');
const packaging = ['dist', 'pack'].includes(process.env.npm_lifecycle_event);

// A release must contain the helper built from this checkout. Never silently
// ship an older executable after a failed or skipped Swift compilation.
if (!packaging && fs.existsSync(output) && fs.statSync(output).mtimeMs >= fs.statSync(source).mtimeMs) {
  process.exit(0);
}
const temporary = output + '.build-' + process.pid;
try {
  const result = spawnSync(
    'xcrun',
    [
      'swiftc',
      '-O',
      '-target',
      'arm64-apple-macosx14.2',
      '-framework',
      'CoreAudio',
      '-framework',
      'AVFoundation',
      '-framework',
      'Foundation',
      source,
      '-o',
      temporary,
    ],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) {
    if (packaging || fs.existsSync(output)) throw new Error('Could not rebuild the Mac audio helper.');
    console.warn('System audio unavailable. Install Xcode command line tools to enable it.');
  } else {
    fs.chmodSync(temporary, 0o755);
    fs.renameSync(temporary, output);
  }
} finally {
  fs.rmSync(temporary, { force: true });
}
