# Voxa for Android

The 0.3.1 test APK runs on **ARM64 phones running Android 13 or later**. It includes the multilingual Whisper Base Q5_1 model and a native Kotlin input method. It requires no account, speech service or model download on the phone. Each recording can last up to 60 seconds. There is no quota on the number of recordings.

## Try the APK

1. Download the APK and checksum together from your private build page. In Chrome, use **Having trouble downloading? → Prepare APK → Save verified APK** if the direct link fails. Keep the tab open while it checks the file. To verify a direct download on a Mac, run `shasum -a 256 -c Voxa-0.3.1-android.apk.sha256` in the folder with both files.
2. Open the APK from Downloads. If you already have the signed 0.3.0 test build, choose **Update** to keep your preferences. Only allow installation from a source you trust. Turn that permission back off after installation. Keep Play Protect enabled. If the device is managed or blocks sideloading, use the Android Studio development route if your device policy allows it.
3. Open **Voxa** and tap **Allow**. Choose microphone access while using the app. Tap **Shortcut → Hold to talk**. Hold the microphone, wait for **Listening**, say “Meet me at the station at five”, then release. Give the first run time to verify the local model. The app needs about 60 MB of extra storage for the model after installation.
4. Tap **Enable → Keyboard settings**. Read Android’s warning, turn on **Voxa Keyboard**, return to Voxa and tap **Switch**. Pick **Voxa Keyboard**. You can keep Gboard enabled and switch back with the keyboard key.
5. Test in a blank note. Tap **Shortcut** on the keyboard and check that **Hold to talk** is marked. Hold the mic, speak and release. Keep the cursor in position. Tap **Cancel** to discard a recording or transcription. Voxa requests a single insertion. Check the result yourself before sending.

If in-app recognition works but the keyboard does not, check the selected keyboard, microphone permission, the phone’s microphone privacy switch and whether another app is recording. Microphone availability while using an input method varies by device. Avoid relying on it for important text until you test your phone.

## Choose the mic shortcut

Open **Shortcut** under the mic in Voxa or at the top left of the Voxa keyboard. The checked choice is saved on this phone and applies to both places. **Back** on the keyboard or **Cancel** in the app leaves the current choice unchanged.

| Shortcut | Start | Finish |
| --- | --- | --- |
| Hold to talk | Press and keep holding the mic | Release, even after a very short press |
| Tap to toggle | Tap the mic once | Tap it again |
| Tap or hold (default) | Tap for hands-free recording or hold for at least 400 ms | Tap again for hands-free or release after holding |

Dragging off the button during a hold discards that recording. A second finger during the press also cancels it. For accessibility, activating the mic with a screen reader toggles recording in all modes. These shortcuts control the on-screen mic. They do not remap phone buttons.

## What to expect

- The keyboard is a simple English QWERTY layout with numbers, symbols, shift, space and delete. The keyboard key lets you switch back to another input method. There is no floating overlay.
- Tap the language name to choose directly from English, Hindi, Gujarati, automatic detection, Spanish, French, German, Italian, Portuguese, Japanese and Chinese. Recognition quality varies, especially for short or mixed-language utterances. The language selection affects speech, not the typing layout.
- The app and keyboard share **Settings**. Enter one dictionary or snippet mapping per line, for example `vox ah = Voxa` or `my closing = Kind regards, Dev`. Longer triggers win. Expansions do not trigger more substitutions. Smart formatting adds basic English filler cleanup, numeric corrections and spoken line breaks.
- Changing fields, moving the cursor, hiding the keyboard or manually typing during transcription can discard the result. Unsupported fields, including detected passwords, disable the microphone. Unknown cursor positions and unexpected scripts for Hindi and Gujarati use an explicit **Insert** step with a 30-second timeout. An editor can still ignore a request.
- The app requests only `RECORD_AUDIO`. It uses no clipboard for dictation, no Accessibility service, no analytics, and no network permission. It processes audio in memory. Your dictionary, snippets and preferences are saved in app-private storage. Avoid secrets. There is no persistent transcript history. The receiving app controls its own data.

## Build from source

Use Android Studio with JDK 17, Android SDK Platform 35, Build Tools 35, NDK 27.2.12479018 and CMake 3.22.1. The dependency preparation step requires Python 3.12 or newer. From the repository root on a Mac or Linux machine, run the following.

```sh
cd mobile/android
python3 prepare.py
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

On Windows use `gradlew.bat`. Open `mobile/android` in Android Studio after preparation, or configure the Android SDK using `ANDROID_HOME`. The debug APK is in `app/build/outputs/apk/debug/`. If you have a device attached with USB debugging authorized, `./gradlew :app:installDebug` builds and installs the debug variant. A locally signed app cannot replace an APK signed with another key. Uninstalling clears preferences and removes the keyboard registration.

The Gradle wrapper pins the distribution checksum. The preparation script verifies a pinned [whisper.cpp](https://github.com/ggml-org/whisper.cpp/tree/v1.8.3) source archive and [multilingual model](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin) before use. The app verifies the bundled model before decoding. Speech credits are in `app/src/main/assets/NOTICE.txt`. Kotlin and Gradle are available under [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0).

## Verification and remaining checks

The personal test build was assembled with the Android SDK command-line tools, Kotlin 2.1.21, D8 8.8.34, CMake and the NDK. It is signed with a private test key kept outside this repo. The full Gradle task graph still needs a run in an Android development environment.

The host checks exercised the speech engine on 16 kHz PCM and ran the formatting and shortcut unit tests. APK checks included version, architecture, input method registration, signature, model checksum, permissions and 16 KB native alignment. Hardware microphone capture, thermal performance and real editor insertion still need phone testing.

Before a wider release, check these cases on at least a Pixel and a Samsung phone.

- Use airplane mode before the first recording. Test both the app and keyboard, and time the first and second transcriptions.
- Select each shortcut from the app and keyboard. Reopen Voxa to verify the saved choice. Check short releases, a second tap, sliding away, a second finger, switching fields during a tap, cancellation while working and microphone denial. Hold until the 60-second limit and check that releasing during transcription keeps the result.
- Change the field or selection during transcription. Switch keyboards, lock the phone, rotate and interrupt with a call. Check that nothing is inserted into another field.
- Use a dummy password field, a regular note, a draft message and a browser text area. Verify no duplicate insertion, clipboard changes or automatic send.
- Compare Hindi, Gujarati and English against known phrases. Check names, numbers and negations separately.
