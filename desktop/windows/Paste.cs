// Type ordinary text directly. Clipboard fallback is opt-in. Preserve opaque
// memory formats byte-for-byte, never deserialize another app's clipboard.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class Paste {
    [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr window);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern bool EmptyClipboard();
    [DllImport("user32.dll")] static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern int CountClipboardFormats();
    [DllImport("user32.dll")] static extern uint EnumClipboardFormats(uint format);
    [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
    [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint format, IntPtr handle);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr mem);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr size);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr mem);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr mem);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr mem);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern uint SendInput(uint count, KeyInput[] inputs, int size);

    // x64 INPUT with the KEYBDINPUT members at their native offsets.
    [StructLayout(LayoutKind.Explicit, Size = 40)]
    struct KeyInput {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public ushort key;
        [FieldOffset(10)] public ushort scan;
        [FieldOffset(12)] public uint flags;
    }
    static KeyInput Key(ushort key, bool up) {
        return new KeyInput { type = 1, key = key, flags = up ? 2u : 0u };
    }

    static bool Modified() {
        foreach (int key in new int[]{ 0x10, 0x11, 0x12, 0x5b, 0x5c })
            if ((GetAsyncKeyState(key) & 0x8000) != 0) return true;
        return false;
    }

    // Submit the UTF-16 units (including both halves of any surrogate pair)
    // together. Never retry a partial or unconfirmed insertion via paste.
    static bool TypeText(string text, Func<bool> focused) {
        const uint UnicodeKey = 0x0004, KeyUp = 0x0002;
        var keys = new KeyInput[text.Length * 2];
        for (int i = 0; i < text.Length; i++) {
            keys[2*i] = new KeyInput { type = 1, scan = text[i], flags = UnicodeKey };
            keys[2*i+1] = new KeyInput { type = 1, scan = text[i], flags = UnicodeKey | KeyUp };
        }
        if (!focused() || Modified()) return false;
        return SendInput((uint)keys.Length, keys, Marshal.SizeOf(typeof(KeyInput))) == keys.Length;
    }

    static bool Open(IntPtr owner, int attempts) {
        for (int count = 0; count < attempts; count++) {
            if (OpenClipboard(owner)) return true;
            Thread.Sleep(15);
        }
        return false;
    }

    static bool Snapshot(List<KeyValuePair<uint, byte[]>> contents) {
        long remaining = 16 * 1024 * 1024;
        int count = CountClipboardFormats();
        if (count > 128) return false;
        uint format = 0;
        for (int i = 0; i < count; i++) {
            format = EnumClipboardFormats(format);
            // Owner-display, bitmap, palette, metafile, private and delayed
            // formats can require app-specific handles. Leave those untouched.
            if (format == 0 || format == 2 || format == 3 || format == 9 ||
                format == 14 || (format > 17 && format < 0xc000)) return false;
            IntPtr handle = GetClipboardData(format);
            if (handle == IntPtr.Zero) return false;
            ulong bytes = GlobalSize(handle).ToUInt64();
            if (bytes == 0 || bytes > (ulong)remaining) return false;
            IntPtr pointer = GlobalLock(handle);
            if (pointer == IntPtr.Zero) return false;
            try {
                byte[] data = new byte[(int)bytes];
                Marshal.Copy(pointer, data, 0, data.Length);
                contents.Add(new KeyValuePair<uint, byte[]>(format, data));
                remaining -= data.Length;
            } finally { GlobalUnlock(handle); }
        }
        return EnumClipboardFormats(format) == 0;
    }

    static bool Put(uint format, byte[] data) {
        if (format == 0) return false;
        IntPtr handle = GlobalAlloc(0x42, (UIntPtr)data.Length);
        if (handle == IntPtr.Zero) return false;
        try {
            IntPtr pointer = GlobalLock(handle);
            if (pointer == IntPtr.Zero) return false;
            try { Marshal.Copy(data, 0, pointer, data.Length); }
            finally { GlobalUnlock(handle); }
            if (SetClipboardData(format, handle) == IntPtr.Zero) return false;
            handle = IntPtr.Zero; // Windows now owns the memory
            return true;
        } finally { if (handle != IntPtr.Zero) GlobalFree(handle); }
    }

    public static bool Insert(IntPtr owner, string text, bool editing, bool allowClipboard, Func<bool> focused) {
        bool direct = !editing && text.Length <= 1024;
        foreach (char ch in text) {
            if (ch == '\n' || ch == '\r' || ch == '\t' || ch == '\u2028' || ch == '\u2029') direct = false;
            else if (Char.IsControl(ch)) return false;
        }
        if (direct) return TypeText(text, focused);
        if (!allowClipboard || Modified()) return false;
        var backup = new List<KeyValuePair<uint, byte[]>>();
        uint version = 0;
        bool replaced = false;
        try {
            if (!Open(owner, 10)) return false;
            try {
                if (!Snapshot(backup) || !EmptyClipboard()) return false;
                replaced = true;
                // Ask Windows to omit this transient payload from history and sync.
                if (!Put(RegisterClipboardFormat("CanIncludeInClipboardHistory"), new byte[4]) ||
                    !Put(RegisterClipboardFormat("CanUploadToCloudClipboard"), new byte[4]) ||
                    !Put(RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing"), new byte[4]) ||
                    !Put(13, Encoding.Unicode.GetBytes(text + "\0"))) return false;
            } finally {
                CloseClipboard();
                // Windows may synthesize additional text formats on close.
                // Check both the final sequence and owner before using them.
                version = GetClipboardSequenceNumber();
            }

            // Do not bring another app forward, release the user's modifiers,
            // or append Enter. Submit only the standard paste chord.
            if (version == 0 || !focused() || Modified()) return false;
            if (GetClipboardOwner() != owner || GetClipboardSequenceNumber() != version) return false;
            var keys = new [] { Key(17, false), Key(86, false), Key(86, true), Key(17, true) };
            if (SendInput(4, keys, Marshal.SizeOf(typeof(KeyInput))) != 4) return false;
            Thread.Sleep(250); // let asynchronous paste consumers read the payload
            return true;
        } finally {
            // Never overwrite a newer user copy, including one made during paste.
            try {
                if (replaced && Open(owner, 80)) {
                    try {
                        if (GetClipboardOwner() == owner && GetClipboardSequenceNumber() == version && EmptyClipboard())
                            foreach (var item in backup) Put(item.Key, item.Value);
                    } finally { CloseClipboard(); }
                }
            } finally {
                // Clear the transient copies even when a format was unsupported.
                foreach (var item in backup) Array.Clear(item.Value, 0, item.Value.Length);
            }
        }
    }
}
