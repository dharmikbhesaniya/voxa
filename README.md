# Voxa Local

Dictate, edit, and keep notes on your own computer. This experimental desktop app runs Whisper on the CPU. Core dictation has no subscription, account, API key, paid inference service, or word quota. You provide the computer, disk space and initial downloads.

## Mobile test builds

- **[Android 13+ on ARM64](mobile/android/README.md)** includes offline Whisper Base, a volume-button shortcut and an optional voice keyboard. Choose Volume up or Volume down, complete setup and tap Start shortcut. With Resume after restart enabled, the shortcut returns after the first unlock. Keep your usual keyboard, hold the button while speaking in a text field and release to insert. The Android guide covers APK installation, checksums and building from source.
- **[iPhone with iOS 18+](mobile/ios/README.md)** supports on-device speech, writing preferences, custom phrases and hold-to-talk on the Voxa keyboard. Choose **Keep ready → Until stopped** and confirm **Start keyboard session** to dictate across apps. The microphone stays active throughout the session. Tap **End** on the keyboard or choose an idle timeout to conserve battery. Without keyboard Full Access, you can review and insert text manually. Install with Xcode and a free Apple Account.

The phone projects live under `mobile/`. The commands below are for the desktop app.

## Start here

### Mac with Apple silicon

Use macOS Sonoma 14 or newer. On the private download page, choose **Prepare ZIP**, wait for verification and click **Save verified ZIP**. If the connection drops, resume in the same tab. For a direct download, save the accompanying checksum in the same folder and run `shasum -a 256 -c Voxa-Local-0.3.0-macOS-arm64.zip.sha256` there. Look for `OK`. Quit the previous version from the menu bar, expand the ZIP, and move **Voxa Local.app** to **Applications**. This build is signed ad hoc and lacks Apple notarization. See [Apple's guidance](https://support.apple.com/en-us/102445) if macOS cannot verify the developer. Only approve software you trust.

**Run from this branch without downloading the app ZIP.** Install [Node.js 24 LTS](https://nodejs.org/en/download) for Apple silicon and Git. If the Mac prompts you for Command Line Tools, finish installation first. Quit any running copy of Voxa, then use Terminal in a folder where `voxa-local` does not already exist.

```sh
git clone --single-branch --branch codex/local-dictation https://github.com/dharmikbhesaniya/voxa.git voxa-local
cd voxa-local
node -p process.arch
npm ci
npm test
npm start
```

Check that the architecture prints `arm64` before installing dependencies. The first run downloads Electron. For future launches, run `npm start` inside the same folder. To build a Mac ZIP locally, quit Voxa and run `npm run dist`. Find the ZIP in `dist/`.

### Dictate in another Mac app

1. Open Voxa and click **Download Whisper Base** once. Wait for **Ready offline**.
2. In **Settings → Shortcuts and insertion → Hold key**, choose **Fn** (default), **Right Option**, **Volume up** or **Volume down**. For Fn, set **System Settings → Keyboard → Press 🌐 key to** (or **Press fn key to**) to **Do Nothing**. Quit other apps that use Fn for dictation.
3. Enable **Dictate in other apps** and select **Allow access**. Grant **Microphone** and **Accessibility** in **System Settings → Privacy & Security**. Look for **Voxa Local** or **Electron** when running from source. If necessary, use the plus button under Accessibility to add the installed app, then quit and reopen it.
4. Click in a TextEdit document. Hold the chosen key alone, wait for **Listening**, speak, then release. Right Option and volume keys take about half a second to trigger. Keep the cursor in the field while Voxa transcribes. The result goes at the caret or replaces the selection. Press **Esc** to cancel.
5. To disable the hold shortcut, turn off **Dictate in other apps**. The separate **Hands-free key** (F8 by default) and microphone button record into Voxa for review.

The Mac shortcut uses Accessibility to identify a writable field. It compares the focused app and field again before insertion, including the selection range when available. It does not read the field's text or use the clipboard. Direct insertion uses the selected-text attribute. For editable fields without that attribute, Voxa can send one line of Unicode text up to 1,024 UTF-16 units to the same process. Some apps ignore those events. Some keyboards handle Fn entirely in hardware. macOS can still change the volume during a hold. Try Right Option if your keyboard or macOS reserves the chosen key.

### Windows x64

Use Windows 10 or 11 x64 with .NET Framework 4.8 and the [Microsoft Visual C++ x64 runtime](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist). This test package is unsigned. If your system blocks it, build from reviewed source.

1. Choose **Prepare ZIP → Save verified ZIP**. For a direct download, run `Get-FileHash .\Voxa-Local-0.3.0-Windows-x64-test.zip -Algorithm SHA256` in PowerShell in the download folder. Check that the hash matches the accompanying checksum.
2. Quit the previous copy from the system tray. Use **Extract All** to unpack the whole ZIP into a permanent folder, then open `Voxa Local.exe`. Click **Download Whisper Base**, wait for **Ready offline**, and allow desktop apps to use the microphone in Windows privacy settings.
3. In **Settings → Shortcuts and insertion**, choose a **Talk key** from **F6–F11** (default F8), **Volume up** or **Volume down**. Turn on **Insert into active app** to type directly. Leave **Allow clipboard fallback** off to keep the clipboard untouched.
4. Click in Notepad, hold the key until **Listening** appears, speak, release and keep the cursor still. Volume keys need about half a second. A quick tap adjusts the volume. If the shortcut is unavailable, try a function key.

Windows checks the original focused control and rejects password fields. Direct typing supports one line of up to 1,024 UTF-16 units without tabs. Longer passages, line breaks, tabs and voice edits of selected text need **Allow clipboard fallback** for automatic insertion. With that option on, Voxa tries to save and restore compatible clipboard contents around the paste. Clipboard managers may retain copies. Selection commands also require a compatible accessibility provider and explicit permission to read the selection.

### Keep Voxa ready after restart

In the packaged Mac or Windows app, turn on **Settings → Shortcuts and insertion → Start at login** once. Approve Voxa in **System Settings → General → Login Items** on Mac if prompted. On Windows, check **Settings → Apps → Startup**. Restart and sign in. Look for Voxa in the menu bar or system tray. The dashboard stays hidden and the microphone stays off until you start dictating. This setting is unavailable with `npm start`.

Closing the dashboard cancels any current job and leaves the shortcut available. Choose **Open Voxa** to return or **Quit Voxa** to exit for the session. To stop automatic launches, turn off **Start at login**. If you move or replace the app, recheck permissions and the login setting in the installed copy.

### Other ways to run Voxa

**Linux x64 test archive** — Extract the folder and run `./voxa-local` from it in a desktop session. The OS must support Chromium's sandbox. A working desktop keyring is needed for persistent storage.

**From source** — Use Node.js 24 LTS, npm and the matching native OS. On Windows the build uses the .NET Framework x64 compiler and UI Automation assemblies. Install dependencies once.

```sh
npm ci
npm test
npm start
```

1. Click **Download Whisper Base**. Wait for **Ready offline**. The model is downloaded once from Hugging Face, checked against the pinned file sizes and SHA-256 hashes, then cached under the app's user data folder. The desktop packages do not contain model weights.
2. Click the microphone, allow microphone access and speak. Click again to transcribe. Try “Coffee at two, actually three” or “one apples two pears”. Alternatively choose **Import audio**. Each recording or file can be up to 20 minutes. Imports are limited to 256 MiB and formats supported by the system's Electron build.
3. Review the result. **Copy**, **Save note**, or export a text file. Select a passage and use **Rewrite** to edit just that part. **Undo** restores the previous editor state. Turn off **Append dictations** to replace the editor each time.
4. Closing the window hides Voxa. Choose **Quit Voxa** from the system tray to exit. Editor text and session context are temporary. Save what you need before quitting.

## Speak across apps

| Action | macOS | Windows x64 | Linux |
| --- | --- | --- | --- |
| Dictate | Hold Fn, Right Option or a volume key | Hold F6–F11 or a volume key | Press F8 to start and stop |
| Hands-free | Toggle F8 in Voxa | Double-tap F8, then tap once to finish | Toggle F8 |
| Cancel | Esc or menu bar | Esc or tray menu | Esc or tray menu |
| Transfer text | Enable Dictate in other apps | Enable Insert into active app | Copy manually |
| Edit a selection by voice | Use Rewrite in Voxa | Opt in, select text, press Ctrl+Shift+F8, speak, then press F8 | Use Rewrite in Voxa |

Replace F8 in these instructions with your chosen function key. On Windows, choosing a volume key disables double-tap and selection commands. On either desktop, a volume hold requires a supported text field. If the OS or another app reserves a key, try another or use the microphone button. Secure inputs, known terminal apps, unsupported controls and focus changes can prevent insertion. Check Voxa's editor for the transcript. Avoid dictating secrets or executable commands.

## Choose a model and writing style

| Whisper model | Approximate download | Suggested use |
| --- | ---: | --- |
| Tiny | 44 MB | Quick trial on limited hardware |
| Base | 80 MB | Default for everyday testing |
| Small | 252 MB | Compare with Base on your speech |
| Large v3 Turbo | 1.09 GB | Try on a machine with more memory. Transcription only |

Choose automatic language detection or one of 99 language codes. Auto detection uses the first speech segment. Short or mixed-language speech can be difficult. Tiny and Base performed poorly on Hindi and Gujarati samples. Review names, numbers, language and script. [See the local accuracy checks](QUALITY.md). English translation is available with Tiny, Base and Small.

- **Writing** offers Natural, Casual, Formal, Email, Notes, Code, AI prompt and Verbatim. Automatic style uses the destination app for Mac hold keys and Windows shortcut dictation. You can override styles per app. Browser tabs are not inspected.
- **Formatting** supports filler removal, some spoken corrections, punctuation, line breaks, lists, currency, email addresses, Markdown and code identifiers. The most extensive rules are in English. Use Verbatim to skip extra formatting, hints and automatic rewriting.
- **Dictionary** stores preferred spellings and can suggest a change when you correct one word. Confirm it to remember it. **Snippets** expand phrases into reusable text. Both can be imported and exported in JSON. **Context** supplies temporary spelling hints and identifiers.
- **Commands** include “make it formal”, “bullet points”, “upper case” and “clean this up”. These run locally with built-in rules. “Press enter” formats a line break. Voxa does not press Enter or send messages.
- **Optional AI** uses a separate, locally installed [Ollama](https://ollama.com/) service for summaries, meeting notes, translation, replies and custom instructions. Download a compatible text model, start Ollama with `OLLAMA_NO_CLOUD=1`, then use **Settings → Optional local AI → Find local models**. Review that model's license and memory requirements. Only the local service at `127.0.0.1:11434` is contacted for writing. It receives the text, instructions and context you choose to process. Keep automatic rewriting off if you want to approve every use.

## Storage and privacy

Voxa processes audio in memory. It does not save recordings, upload dictation to a speech API or request a cloud key. Model downloads disclose normal request metadata to the host. Saved notes, vocabulary and settings use an AES-GCM vault and Electron's OS-protected key storage. If a secure keyring is unavailable, the app warns you and uses session-only storage. Encrypted storage cannot protect against other software running under your unlocked account.

History, usage statistics, selection commands, automatic insertion, clipboard fallback, launch at login and the writing model start off. History may expire after 24 hours while running or on the next launch, or stay until deleted. Statistics are a separate opt-in. **Reset Voxa** clears the local vault and leaves model files in place. Exports, clipboard copies, third-party services and the receiving app are outside this vault.

## Development and verification

- `npm run smoke` checks the Electron UI with a separate test profile. A Linux CI host can use `xvfb-run -a npm run smoke`.
- `npm run pack` builds an unpacked app. `npm run dist` builds for the current OS without publishing. On an Apple silicon Mac, run it after `npm ci` to make the arm64 test ZIP in `dist/`. GitHub Actions is configured for pull requests and manual runs on Windows, macOS and Linux. The macOS target uses ad hoc signing for local tests. Developer ID signing, notarization and automatic updates are not configured.
- `npm run bench -- sample.wav --reference expected.txt --model base --language en --download` measures word error rate and latency. Omit `--download` after setup. The CLI has a separate cache under `.cache/voxa`.
- `npm run smoke -- --cache .cache/voxa --wav sample.wav --expect hello` also checks offline import and the microphone pipeline using a known 16 kHz mono PCM WAV containing “hello”. Choose an expected word actually present in your recording.
- The desktop main process, Windows bridge, speech worker and vault are under `desktop/`. The sandboxed editor, capture worklet, settings, library and formatter are in `src/`. Tests live in `test/`.

This branch is an independent desktop implementation in [dharmikbhesaniya/voxa](https://github.com/dharmikbhesaniya/voxa), a fork of [bennettc1213/voxa](https://github.com/bennettc1213/voxa). The earlier client, marketing page and release links remain in Git history. No rights to redistribute inherited assets or code are assumed. See `NOTICE.txt` for icon attribution. Review third-party terms and signing before public distribution.

Team administration, cloud synchronization, IDE extensions, automatic screen reading and enterprise controls are outside this build. There has been no controlled comparison with Wispr Flow. Use the benchmark and a hands-on platform test before relying on it.
