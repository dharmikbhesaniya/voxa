# Voxa Local

Dictate, edit, and keep notes on your own computer. This experimental desktop app runs Whisper on the CPU. Core dictation has no subscription, account, API key, paid inference service, or word quota. You provide the computer, disk space and initial downloads.

## Start here

**Mac with Apple silicon** — Use macOS Sonoma 14 or newer. The speech runtime requires this version. Download the macOS arm64 ZIP and its checksum from the test release. In the download folder, check the ZIP with `shasum -a 256 -c Voxa-Local-0.1.0-macOS-arm64.zip.sha256`. Double-click the ZIP, move **Voxa Local.app** to **Applications**, then open it. This test build is ad hoc signed and has no Apple notarization. If macOS cannot verify the developer, review [Apple's guidance](https://support.apple.com/en-us/102445). Only approve a build you trust. Leave macOS security protections enabled.

Choose **Download Whisper Base** and allow the microphone when prompted. Click the microphone once to start and again to stop. Try **Fn + F8** if F8 controls media playback. Use **Copy** and **Command + V** to transfer the result. To change microphone access, open **System Settings → Privacy & Security → Microphone**. The menu bar icon lets you reopen or quit Voxa.

**Windows x64 test ZIP** — Extract the entire folder, then open `Voxa Local.exe`. The test package is unsigned. Use Windows 10 or 11 x64 with .NET Framework 4.8 and the [Microsoft Visual C++ x64 runtime](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist). Check the archive checksum before use. If your system blocks it, build from reviewed source.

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

| Action | Windows x64 | macOS and Linux |
| --- | --- | --- |
| Dictate | Hold F8 and release | Press F8 to start and again to stop |
| Hands-free | Double-tap F8, then tap once to finish | Same toggle |
| Cancel | Esc or tray menu | Esc or tray menu |
| Transfer text | Copy or opt in to automatic paste | Copy and paste manually |
| Edit another app's selection | Opt in, select text, press Ctrl+Shift+F8, speak, then press F8 | Paste into Voxa's editor and use Rewrite |

The talk key can be changed from F6 through F11. OS restrictions and other apps can prevent global registration. Use the microphone button if a shortcut is unavailable. Windows tries to match the original focused control and checks for a password field. Selection commands require a compatible accessibility provider and a fresh shortcut gesture. Automatic paste uses the clipboard and tries to restore it. A changed destination, unsupported clipboard content or inaccessible control can leave the result in Voxa. Clipboard managers can still see copies. Never rely on automatic insertion for sensitive fields or executable text.

## Choose a model and writing style

| Whisper model | Approximate download | Suggested use |
| --- | ---: | --- |
| Tiny | 44 MB | Quick trial on limited hardware |
| Base | 80 MB | Default for everyday testing |
| Small | 252 MB | Compare with Base on your speech |
| Large v3 Turbo | 1.09 GB | Try on a machine with more memory. Transcription only |

Choose automatic language detection or one of 99 language codes. Auto detection uses the first speech segment. Short or mixed-language speech can be difficult. Tiny and Base performed poorly on Hindi and Gujarati samples. Review names, numbers, language and script. [See the local accuracy checks](QUALITY.md). English translation is available with Tiny, Base and Small.

- **Writing** offers Natural, Casual, Formal, Email, Notes, Code, AI prompt and Verbatim. Automatic style uses the Windows foreground executable on shortcut dictation. You can override styles per app. Browser tabs are not inspected.
- **Formatting** supports filler removal, some spoken corrections, punctuation, line breaks, lists, currency, email addresses, Markdown and code identifiers. The most extensive rules are in English. Use Verbatim to skip extra formatting, hints and automatic rewriting.
- **Dictionary** stores preferred spellings and can suggest a change when you correct one word. Confirm it to remember it. **Snippets** expand phrases into reusable text. Both can be imported and exported in JSON. **Context** supplies temporary spelling hints and identifiers.
- **Commands** include “make it formal”, “bullet points”, “upper case” and “clean this up”. These run locally with built-in rules. “Press enter” formats a line break. Voxa does not press Enter or send messages.
- **Optional AI** uses a separate, locally installed [Ollama](https://ollama.com/) service for summaries, meeting notes, translation, replies and custom instructions. Download a compatible text model, start Ollama with `OLLAMA_NO_CLOUD=1`, then use **Settings → Optional local AI → Find local models**. Review that model's license and memory requirements. Only the local service at `127.0.0.1:11434` is contacted for writing. It receives the text, instructions and context you choose to process. Keep automatic rewriting off if you want to approve every use.

## Storage and privacy

Voxa processes audio in memory. It does not save recordings, upload dictation to a speech API or request a cloud key. Model downloads disclose normal request metadata to the host. Saved notes, vocabulary and settings use an AES-GCM vault and Electron's OS-protected key storage. If a secure keyring is unavailable, the app warns you and uses session-only storage. Encrypted storage cannot protect against other software running under your unlocked account.

History, usage statistics, selection commands, paste and the writing model start off. History may expire after 24 hours while running or on the next launch, or stay until deleted. Statistics are a separate opt-in. **Reset Voxa** clears the local vault and leaves model files in place. Exports, clipboard copies, third-party services and the receiving app are outside this vault.

## Development and verification

- `npm run smoke` checks the Electron UI with a separate test profile. A Linux CI host can use `xvfb-run -a npm run smoke`.
- `npm run pack` builds an unpacked app. `npm run dist` builds for the current OS without publishing. On an Apple silicon Mac, run it after `npm ci` to make the arm64 test ZIP in `dist/`. GitHub Actions is configured for pull requests and manual runs on Windows, macOS and Linux. The macOS target uses ad hoc signing for local tests. Developer ID signing, notarization and automatic updates are not configured.
- `npm run bench -- sample.wav --reference expected.txt --model base --language en --download` measures word error rate and latency. Omit `--download` after setup. The CLI has a separate cache under `.cache/voxa`.
- `npm run smoke -- --cache .cache/voxa --wav sample.wav --expect hello` also checks offline import and the microphone pipeline using a known 16 kHz mono PCM WAV containing “hello”. Choose an expected word actually present in your recording.
- The desktop main process, Windows bridge, speech worker and vault are under `desktop/`. The sandboxed editor, capture worklet, settings, library and formatter are in `src/`. Tests live in `test/`.

This branch is an independent desktop implementation in [dharmikbhesaniya/voxa](https://github.com/dharmikbhesaniya/voxa), a fork of [bennettc1213/voxa](https://github.com/bennettc1213/voxa). The earlier client, marketing page and release links remain in Git history. No rights to redistribute inherited assets or code are assumed. See `NOTICE.txt` for icon attribution. Review third-party terms and signing before public distribution.

This build has no mobile keyboard, team administration, cloud synchronization, IDE extension, automatic screen reading or enterprise controls. There has been no controlled comparison with Wispr Flow. Use the benchmark and a hands-on platform test before relying on it.
