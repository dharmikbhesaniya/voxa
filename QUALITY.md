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

## Desktop checks

- The Linux x64 packaged app was exercised under Xvfb using a fresh profile and a separate profile with cached Base files. We tested startup, editing, undo, notes, dictionary, settings, cancellation, file transcription, simulated microphone audio through the worklet, history and word counts.
- The Windows x64 build was cross-packaged. The helper compiled against .NET Framework 4.8. Executable architecture, native dependencies, application source and ZIP integrity were checked. Windows shortcuts, focus, clipboard restoration and insertion still require a live Windows test.
- There was no physical microphone, macOS runtime, live Ollama model or paid reference service in these checks. Local writing requests were tested with mock responses. No signed installers have been released.
- Before enabling Windows paste, test a plain editor, a changed selection, another app gaining focus and clipboard restoration. Keep auto-paste off in sensitive contexts. Before relying on persistent notes, confirm that no keyring warning is shown and reopen a saved test note after restarting.

## Apple silicon test ZIP

The v0.1.0 Mac test build targets arm64 and requires macOS 14 or later for the native ONNX runtime. It was cross-packaged on Linux from Electron 45.7.0 with locked Darwin arm64 dependencies, then signed ad hoc using rcodesign. Offline checks covered all 19 Mach-O files, nine bundle signatures, the ASAR header and source, the microphone usage message, the app icon and ZIP contents including framework links. These checks cannot establish Apple notarization, Gatekeeper approval or actual Mac behavior. Test startup, the microphone prompt, F8 toggle and a short offline dictation on macOS before relying on the app.
