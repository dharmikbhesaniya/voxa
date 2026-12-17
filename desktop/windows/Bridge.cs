// Built for .NET Framework using the Windows inbox C# 5 compiler.
// The hotkey message loop stays independent of UI Automation and clipboard I/O.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Automation.Text;
using System.Windows.Forms;

internal sealed class Bridge : NativeWindow {
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint modifiers, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int msg, IntPtr wp, IntPtr lp);
    private const int HotKey = 0x0312, Exit = 0x8001, Listening = 0x8002;
    private const uint NoRepeat = 0x4000;
    private readonly System.Windows.Forms.Timer release = new System.Windows.Forms.Timer { Interval = 10 };
    private readonly int key;
    private bool escape;
    private Focus target;

    private Bridge(int functionNumber) {
        key = 0x70 + functionNumber - 1;
        CreateHandle(new CreateParams { Parent = new IntPtr(-3) }); // message-only window
        release.Tick += delegate {
            // Poll the single registered key only, and only until it comes up.
            if ((GetAsyncKeyState(key) & 0x8000) == 0) {
                release.Stop();
                Console.WriteLine("up");
            }
        };
    }

    protected override void WndProc(ref Message m) {
        if (m.Msg == HotKey) {
            if (m.WParam.ToInt32() == 1 && !release.Enabled) {
                Console.WriteLine("down");
                release.Start();
            } else if (m.WParam.ToInt32() == 2 && escape) {
                Console.WriteLine("cancel");
            }
        } else if (m.Msg == Listening) {
            if (m.WParam != IntPtr.Zero && !escape)
                escape = RegisterHotKey(Handle, 2, NoRepeat, 0x1B);
            if (m.WParam == IntPtr.Zero && escape) {
                UnregisterHotKey(Handle, 2);
                escape = false;
            }
        } else if (m.Msg == Exit) {
            Application.ExitThread();
        } else base.WndProc(ref m);
    }

    // A token is valid for one focused control, not just one application.
    // Never request window titles, surrounding text, or a password's value.
    private sealed class Focus {
        public readonly string Id = Guid.NewGuid().ToString("N");
        public readonly IntPtr Window = GetForegroundWindow();
        public readonly string App;
        private readonly AutomationElement control;
        private readonly uint process;
        private TextPatternRange selection;
        private string fingerprint;

        public Focus() {
            if (Window == IntPtr.Zero || GetWindowThreadProcessId(Window, out process) == 0)
                throw new InvalidOperationException();
            using (Process p = Process.GetProcessById((int)process)) App = p.ProcessName;
            control = AutomationElement.FocusedElement;
        }

        public bool Matches(long deadline) {
            if (control == null || Expired(deadline) || GetForegroundWindow() != Window) return false;
            AutomationElement active = AutomationElement.FocusedElement;
            uint owner;
            return active != null && Automation.Compare(control, active)
                && !active.Current.IsPassword
                && active.Current.IsEnabled
                && GetWindowThreadProcessId(Window, out owner) != 0 && owner == process
                && GetForegroundWindow() == Window && !Expired(deadline);
        }

        private TextPatternRange SelectedRange() {
            object pattern;
            if (!control.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return null;
            var ranges = ((TextPattern)pattern).GetSelection();
            return ranges != null && ranges.Length == 1 ? ranges[0] : null;
        }

        private static string Fingerprint(string value) {
            using (var hash = SHA256.Create())
                return Convert.ToBase64String(hash.ComputeHash(Encoding.UTF8.GetBytes(value)));
        }

        public string ReadSelection(long deadline) {
            if (selection != null) return "";
            TextPatternRange range = SelectedRange();
            if (range == null) return "";
            string value = range.GetText(65537);
            if (String.IsNullOrEmpty(value) || value.Length > 65536 || !Matches(deadline)) return "";
            selection = range.Clone();
            fingerprint = Fingerprint(value);
            return Encode(value);
        }

        // A spoken edit may take several seconds. Reject an edit if the user
        // moved the selection or changed its text within the same control.
        public bool CanInsert(long deadline) {
            if (!Matches(deadline)) return false;
            if (selection == null) return true; // ordinary dictation never reads text
            TextPatternRange active = SelectedRange();
            return active != null && selection.Compare(active)
                && Fingerprint(active.GetText(65537)) == fingerprint && Matches(deadline);
        }
    }

    private static string Encode(string value) {
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(value));
    }

    private static bool Expired(long deadline) {
        return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= deadline;
    }

    private string Dispatch(string[] fields) {
        long deadline;
        if (!long.TryParse(fields[2], out deadline) || Expired(deadline)) return "";
        if (fields[1] == "target") {
            target = null;
            Focus current = new Focus();
            if (!current.Matches(deadline)) return "";
            target = current;
            return current.Id + "\t" + Encode(current.App);
        }
        Focus previous = target;
        if (previous == null || previous.Id != fields[3]) return "";
        target = null; // Discard stale capabilities even on exceptions or a failed focus check.
        if (fields[1] == "selection") {
            if (!previous.Matches(deadline)) return "";
            string value = previous.ReadSelection(deadline);
            if (value.Length > 0) target = previous;
            return value;
        }
        if (fields[1] != "paste") return "";
        if (!previous.CanInsert(deadline)) return "";
        byte[] raw = Convert.FromBase64String(fields[4]);
        if (raw.Length == 0 || raw.Length > 262144) return "";
        string text = new UTF8Encoding(false, true).GetString(raw);
        if (text.IndexOf('\0') >= 0) return "";
        // Pasting multi-line commands can execute them immediately in terminals.
        if (text.IndexOfAny(new char[]{'\n','\r'}) >= 0 &&
            Array.IndexOf(new string[]{"windowsterminal","powershell","conhost","cmd","pwsh","mintty","wezterm-gui","alacritty"},
                          previous.App.ToLowerInvariant()) >= 0) return "";
        return Paste.Insert(Handle, text, delegate { return previous.CanInsert(deadline); }) ? "ok" : "";
    }

    private void ReadRequests() {
        try {
            string line;
            while ((line = Console.ReadLine()) != null) {
                if (line == "listen" || line == "idle") {
                    PostMessage(Handle, Listening, new IntPtr(line == "listen" ? 1 : 0), IntPtr.Zero);
                    continue;
                }
                string[] fields = line.Split('\t');
                if (fields.Length != 5) continue;
                string value = "";
                try { value = Dispatch(fields); }
                catch (Exception) { /* Unavailable, blocked or stale control. Do not log private data. */ }
                Console.WriteLine(fields[0] + "\t" + value);
            }
        } finally {
            PostMessage(Handle, Exit, IntPtr.Zero, IntPtr.Zero);
        }
    }

    [STAThread]
    static int Main(string[] args) {
        int number;
        if (args.Length != 1 || !args[0].StartsWith("F") || !int.TryParse(args[0].Substring(1), out number)
            || number < 6 || number > 11) return 2;
        var app = new Bridge(number);
        try {
            for (int retry = 0; !RegisterHotKey(app.Handle, 1, NoRepeat, (uint)app.key); retry++) {
                if (retry >= 10) { Console.WriteLine("failed"); return 1; }
                Thread.Sleep(35); // old helper may still be releasing the shortcut
            }
            Thread worker = new Thread(app.ReadRequests) { IsBackground = true };
            worker.SetApartmentState(ApartmentState.MTA);
            Console.WriteLine("ready");
            worker.Start();
            Application.Run();
        } finally {
            app.release.Dispose();
            UnregisterHotKey(app.Handle, 1);
            if (app.escape) UnregisterHotKey(app.Handle, 2);
            app.DestroyHandle();
        }
        return 0;
    }
}
