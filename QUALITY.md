# What has been checked

This is an early desktop build. These results do not establish accuracy parity with Wispr Flow. They help choose a starting model and locate failures worth fixing.

## Speech checks

We ran the quantized CPU models through Voxa's worker, using the language code for each recording. The input was the validation split of [Google FLEURS](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd) from the Hugging Face dataset viewer. For each locale we took the first row in each of the two speaker gender groups. We converted the viewer audio to 16 kHz mono signed 16-bit PCM. Together these eight short clips last 104.52 seconds. No names, context, style changes or optional writing model were supplied.

| Language | Rows in validation | Reference words | Base errors / WER | Small errors / WER |
| --- | --- | ---: | ---: | ---: |
| English (en_us) | 0, 1 | 48 | 9 / 18.8% | 12 / 25.0% |
| French (fr_fr) | 0, 2 | 79 | 30 / 38.0% | 4 / 5.1% |
| Hindi (hi_in) | 2, 0 | 64 | 66 / 103.1% | 31 / 48.4% |
| Gujarati (gu_in) | 0, 1 | 40 | 40 / 100.0% | 40 / 100.0% |

**Interpretation.** A lower word error rate (WER) is better. We sum the minimum number of word insertions, substitutions and deletions across clips and divide by total reference words. Extra words can take WER above 100%. The benchmark uses each row's raw transcription, Unicode NFKC normalization, lowercasing, apostrophe removal and locale-aware word segmentation. Scoring is script-sensitive. The Base outputs for Hindi and Gujarati often used Latin characters. Small used Devanagari on the Gujarati clips. For these two languages, the app prompts review and suppresses automatic insertion if the manually selected language's expected script is absent and translation is off.

**Limits.** Each language has just two clips. FLEURS uses read speech, and these clips cannot represent natural dictation, background noise, different microphones or code-switching. The scores cover recognition before app formatting. Base and the initial Small measurements are development baselines. The final decoder adds a bounded retry for runaway repetition following particularly poor Tiny results. A French clip that previously produced 229 word errors produced 37 on retry. That output still needs review. The models can generate incorrect text even after a retry.

**Turbo spot checks.** The early build clipped a character partway through Gujarati validation row 1. The same sample after the decoder fix produced a complete Gujarati string with 10 word errors in 16 reference words (62.5%), down from 14. On this shared two-CPU Linux host the final 6.3-second sample took about 99 seconds to transcribe with Turbo, excluding model setup. This mode can be too slow for interactive use. Hindi validation row 0 had 12 errors in 30 reference words (40%) in the initial Turbo check. Neither single sample is a general estimate. The final build allows the full decoder window, retries overlong output in smaller segments and rejects incomplete Unicode characters.

**Other tests.** Both Tiny and Base produced 0 errors against a 22-word reference for the [11-second JFK sample](https://github.com/ggml-org/whisper.cpp/blob/master/samples/jfk.wav) with automatic language selection. That one familiar recording is useful as a regression test. It says little about expected user accuracy. The same sample repeated three times exercised chunking. Model weights are pinned by version, size and SHA-256 in `desktop/inference.cjs`.

## Repeat the check

With Node.js 24 and dependencies installed, extract the accompanying `Voxa-Local-evaluation.zip` inside the checkout. The optional data archive is separate from the source and the app. It includes attribution, dataset IDs and the exact eight audio inputs, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

```sh
node scripts/evaluate.mjs voxa-evaluation --model base --download
node scripts/evaluate.mjs voxa-evaluation --model small --download
```

Drop `--download` for offline runs after the first download. Add `--cache path` to point at a different model cache. The command outputs per-recording and pooled results without transcripts. Failed inferences count as missing all reference words and set a failing exit code. Setup and model loading are excluded from inference times.

For a personal comparison, record the same prompts with different accents, rooms, microphones, proper names, prices and self-corrections. Review exact numbers, negations and names separately. Keep the references separate from spelling hints, and compare the same recordings across models. Supply a folder of PCM WAV clips and a `selected.json` like the following. The key is the audio filename without its extension.

```json
{
  "clip_01": {"language": "en", "reference": "Send the two reports by Friday."}
}
```

For one clip use `npm run bench -- clip_01.wav --reference transcript.txt --model base --language en`. Use `--show` only when it is safe to print the private transcription.

## Earlier desktop checks

- The Linux x64 packaged app was exercised under Xvfb using a fresh profile and a separate profile with cached Base files. We tested startup, editing, undo, notes, dictionary, settings, cancellation, file transcription, simulated microphone audio through the worklet, history and word counts.
- The Windows x64 build was cross-packaged. The helper compiled against .NET Framework 4.8. Executable architecture, native dependencies, application source and ZIP integrity were checked. Windows shortcuts, focus, clipboard restoration and insertion still require a live Windows test.
- There was no physical microphone, macOS runtime, live Ollama model or paid reference service in these checks. Local writing requests were tested with mock responses. The Mac test package is signed ad hoc. There is no notarized installer.
- Before relying on persistent notes, confirm that no keyring warning is shown and reopen a saved test note after restarting.

## Apple silicon v0.2.0 test ZIP

The v0.2.0 test ZIP targets Apple silicon with macOS 14 or later. It was cross-packaged on Linux with Electron 45.7.0 and locked Darwin arm64 dependencies. Offline checks covered all 20 Mach-O binaries including Koffi, nine bundle signatures, 385 resource seals, the ASAR header and source files, the microphone usage message, ZIP integrity, executable permissions and framework links. The private download page was tested against the origin in Chromium. It recovered a failed request, paused and resumed the transfer, and saved a ZIP matching the SHA-256 checksum.

The Fn controller tests cover opt-in, permission checks, taps, one insertion per hold, cancellation and locking. Mocked macOS API tests cover changes of focus and selection, protected inputs, error handling, Unicode and the clipboard-free insertion path. An Electron simulation on Linux used a fake microphone, real local Whisper Base and a simulated Mac destination to exercise dictation and cancellation. The macOS-only API loading test is skipped on Linux. These tests cannot establish Gatekeeper acceptance or compatibility with specific Mac apps.

## Desktop v0.3.0 verification

On Linux, 104 tests passed and the macOS-only framework loading check was skipped. An Electron simulation also exercised both desktop configurations with recorded speech and local Whisper Base. With the dashboard hidden, each simulation inserted one transcript at the simulated cursor and left the clipboard untouched. The simulations covered closing the dashboard, a sign-in launch, cancelling on lock or sleep, releasing before the microphone was ready, and volume holds outside an editor.

The Apple silicon package passed offline checks for 20 Mach-O files, nine signed bundles, 385 resource seals, ASAR header hashes, source files and ZIP links and permissions. The Windows x64 helper compiled against .NET Framework 4.8. Offline checks covered the helper, the packaged sources and nine native dependencies. A separate harness ran 29 checks with simulated Windows APIs. These are test builds. The Mac signature is ad hoc and the Windows package is unsigned.

The automated tests in `test/login.test.mjs` simulate login registration, macOS approval, Windows Startup settings and manual launches. The Mac controller and accessibility tests use simulated key states and destinations. The Windows bridge tests in `test/native.test.mjs` exercise messages between Voxa and a simulated helper, including volume holds, changing keys and direct typing without clipboard fallback. These checks cannot establish whether a real keyboard exposes the volume buttons, the OS starts Voxa at sign-in or a particular editor accepts the text. The following device checks are still needed.

### Check on a Mac

1. Follow the [Mac setup](README.md#dictate-in-another-mac-app) and choose Fn. Copy a short, harmless marker to the clipboard before starting.
2. Hold Fn in the middle of a TextEdit sentence. Check that the indicator changes from Starting to Listening, then release after speaking. Confirm the result appears once at the caret, TextEdit stays active and the clipboard still contains the marker.
3. Repeat with a selection in Notes and a regular text input in a browser. Check that unrelated text stays intact. Test a short Fn tap and Esc cancellation.
4. While Voxa is working, switch to another app or move the cursor in a field that exposes its selection. Confirm that the new destination receives nothing and recover the transcript in Voxa. Use only dummy text for all tests.
5. Repeat with Right Option and each volume key. Hold for at least half a second. Check that a tap does not record. Note whether macOS changes the volume during a hold. Turn off **Dictate in other apps** and verify the hold key no longer starts recording. Confirm that F8 still toggles recording into Voxa if available.

### Check on Windows

1. Follow the [Windows setup](README.md#windows-x64) with F8, **Insert into active app** on and **Allow clipboard fallback** off. Copy a harmless marker. Dictate a short line into the middle of a Notepad sentence. Confirm the result appears once and the marker is intact.
2. Try a selection, a browser input and a dummy password field. Change focus while Voxa transcribes. Confirm that no text reaches the password field or a different destination. Check Voxa's editor for the result.
3. Test Esc, F8 double-tap, then each volume key. A short volume tap should adjust volume. A hold in a supported field should start a single recording. Check that a volume hold outside any text field leaves the microphone off.
4. Dictate a multiline passage. Verify it stays in Voxa. Enable clipboard fallback, repeat and check both the inserted text and the restored clipboard. Test selection commands separately with a function key and dummy text.

### Check background use on each desktop

1. Close the dashboard, leave the menu bar or tray icon running, then dictate into a supported field. Lock the computer mid-recording and confirm the session is cancelled.
2. Enable **Start at login** in the packaged app, approve it if prompted, restart and sign in. Confirm the icon appears without opening Voxa manually, the dashboard stays hidden, and the microphone stays off. Check the saved shortcut and insertion again.
3. Turn off **Start at login**, quit Voxa and restart. Confirm Voxa stays closed and a manual launch shows the dashboard.
