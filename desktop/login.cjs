'use strict';

// Only the packaged app can register itself. Read the OS setting each time so
// we respect changes made in macOS Login Items or Windows Startup Apps.
const LOGIN_FLAG = '--voxa-login';
const NAME = 'Voxa Local';

function createLogin(app, platform = process.platform, executable = process.execPath) {
  const mac = platform === 'darwin';
  const windows = platform === 'win32';
  const options = windows ? { path: executable, args: [LOGIN_FLAG] } : {};
  const supported = (mac || windows) && app.isPackaged;
  const transient = mac && executable.includes('/AppTranslocation/');
  const unavailable = (message) => ({ available: false, enabled: false, message });

  function read() {
    if (!supported) return unavailable('Start at login is available in the packaged application.');
    if (transient) return unavailable('Move Voxa Local to Applications and reopen it first.');
    try {
      const item = app.getLoginItemSettings(options);
      if (mac && item.status === 'requires-approval')
        return {
          available: true,
          enabled: false,
          pending: true,
          message: 'Approve Voxa Local in System Settings → General → Login Items.',
        };
      const disabled = windows && item.openAtLogin && item.executableWillLaunchAtLogin === false;
      return {
        available: true,
        enabled: !!item.openAtLogin && !disabled,
        message: disabled ? 'Windows disabled Voxa Local in Settings → Apps → Startup.' : '',
      };
    } catch {
      return unavailable('Could not read your login settings. Check your system settings.');
    }
  }

  function set(enabled) {
    if (typeof enabled !== 'boolean' || !read().available)
      throw new Error('Login settings are unavailable.');
    app.setLoginItemSettings({ ...options, ...(windows ? { name: NAME } : {}), openAtLogin: enabled });
    const result = read();
    if (result.enabled !== enabled && !result.message)
      result.message = 'The change was not confirmed. Check your system login settings.';
    return result;
  }

  function automatic(argv = process.argv) {
    if (!supported || transient) return false;
    if (windows) return argv.includes(LOGIN_FLAG);
    try {
      return app.getLoginItemSettings().wasOpenedAtLogin === true;
    } catch {
      return false;
    }
  }
  return { read, set, automatic };
}

module.exports = { createLogin };
