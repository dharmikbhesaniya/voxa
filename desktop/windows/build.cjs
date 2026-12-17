// Windows 10/11 include the .NET Framework compiler. No runtime script host.
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
if (process.platform === 'win32') {
  const framework = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  execFileSync(
    join(framework, 'csc.exe'),
    [
      '/nologo',
      '/noconfig',
      '/target:exe',
      '/optimize+',
      '/platform:x64',
      '/out:VoxaBridge.exe',
      '/r:System.dll',
      '/r:System.Windows.Forms.dll',
      '/r:' + join(framework, 'WPF', 'UIAutomationClient.dll'),
      '/r:' + join(framework, 'WPF', 'UIAutomationTypes.dll'),
      '/r:' + join(framework, 'WPF', 'WindowsBase.dll'),
      'Bridge.cs',
      'Paste.cs',
    ],
    { cwd: __dirname, stdio: 'inherit', windowsHide: true },
  );
}
