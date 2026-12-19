# Voxa for Android

The 0.4.1 test APK runs on **ARM64 phones running Android 13 or later**. It includes the multilingual Whisper Base Q5_1 model and a native Kotlin input method. It requires no account, speech service or model download on the phone. Each recording can last up to 60 seconds. There is no quota on the number of recordings.

## Try the APK

1. Download the APK and checksum together from your private build page. In Chrome, use **Having trouble downloading? → Prepare APK → Save verified APK** if the direct link fails. Keep the tab open while it checks the file. To verify a direct download on a Mac, run `shasum -a 256 -c Voxa-0.4.1-android.apk.sha256` in the folder with both files.
2. Open the APK from Downloads. If you already have a previous signed test build from this page, choose **Update** to keep your preferences. Only allow installation from a source you trust. Turn that permission back off after installation. Keep Play Protect enabled. If the device is managed or blocks sideloading, use the Android Studio development route if your device policy allows it.
3. Open **Voxa → Volume shortcut**. Select **Volume up** or **Volume down**. Grant microphone access and allow notifications. You can keep Gboard, Samsung Keyboard or another keyboard selected.
4. Tap **Set up Accessibility** and read the disclosure. If you agree, tap **Open Accessibility**. In Android settings find **Voxa volume shortcut** (often under **Installed apps** or **Downloaded apps**) and enable the service. Android's separate two-button Accessibility shortcut is unnecessary.
5. Return to Voxa, leave **Resume after restart** on and tap **Start shortcut** once. Do this once after upgrading from 0.4.0 too, since the old version saved the button without recording whether you had started it. Check that **Active** and the ongoing notification appear. You can now leave the dashboard or dismiss its task.
6. In a blank note, tap where the text belongs. Hold the selected button for about half a second, wait for **Listening**, say “Meet me at the station at five” and release. Keep the cursor still until transcription finishes. The first run verifies and copies the model, using about 60 MB of extra storage. Check the result before sending.

## Resume after restart

After restarting, unlock the phone once. When Android reconnects the enabled Voxa Accessibility service, the **Voxa shortcut** notification should appear. Leave Voxa closed and hold your chosen button in a text field. Wait until **Listening** appears before speaking. The microphone stays off during startup.

If the phone blocks the first microphone start, tap **Resume** in the notification, then hold the volume button again. That action needs no dashboard and starts no recording by itself. If there is no notification after unlock, check the Accessibility service, microphone and notification permissions and the phone’s background restrictions. On devices where Android does not reconnect the service or report a new boot, open Voxa and tap **Start shortcut**.

- **Resume after restart** is on by default. It only restores a shortcut that was started successfully. Switching it off leaves the current session running.
- **Stop**, **Stop shortcut**, dismissing the notification or changing the selected button cancels the saved request. Start the shortcut again to re-enable it.
- Closing the dashboard is fine. A force-stop, app update or same-boot process shutdown may require starting again. You can revoke the Accessibility grant in Android settings.

## Physical volume buttons

- **Quick press** adjusts volume by one step in a supported editor. The other volume button keeps its usual behavior. Outside supported text fields the buttons pass through to Android. Calls, the lock screen, detected passwords, numeric fields and fields with unknown cursor positions are excluded.
- **Hold** starts recording after 450 ms. A noninteractive status indicator shows when to speak. Release within 60 seconds. One insertion is requested at the original cursor or selection. Selected text may be replaced. Voxa never presses Send. A changed editor, moved cursor, screen lock or interruption discards the request.
- **Privacy**. The shortcut starts off. While active it requests Android's key filtering and accessibility input method APIs. Android supplies key events and editor information. Voxa checks for the selected volume key and uses editor identity, input type and selection offsets. It does not request the screen hierarchy, look up the field's text, log typing, simulate paste or save audio. No always-on recording is needed. After a reboot the Accessibility service restores only the button listener and notification. The first deliberate hold in an unlocked editor requests a microphone foreground session before recording.
- **Compatibility**. Some phones reserve volume shortcuts or restrict Accessibility for sideloaded apps. Some editors, games and custom web fields do not expose a usable connection or may ignore the insertion. Android does not confirm delivery. If the indicator never appears, first test in a plain note, check the selected button, notification, microphone privacy switch and Accessibility setting. If a device policy blocks the service, use the app or the optional keyboard.

## Optional on-screen mic and keyboard

The on-screen microphone works without the physical shortcut. In Voxa tap **Mic gesture** to set touch behavior. To try the optional keyboard, tap **Enable → Keyboard settings**, enable **Voxa Keyboard**, return to Voxa, allow the microphone and tap **Switch**. Choose **Voxa Keyboard**. The keyboard key opens Android's keyboard switcher.

Open **Mic gesture** under the mic in Voxa or **Shortcut** at the top left of the Voxa keyboard. The checked choice is saved on this phone and applies to both on-screen microphones. **Back** on the keyboard or **Cancel** in the app leaves the current choice unchanged.

| Shortcut | Start | Finish |
| --- | --- | --- |
| Hold to talk | Press and keep holding the mic | Release, even after a very short press |
| Tap to toggle | Tap the mic once | Tap it again |
| Tap or hold (default) | Tap for hands-free recording or hold for at least 400 ms | Tap again for hands-free or release after holding |

Dragging off the button during a hold discards that recording. A second finger during the press also cancels it. For accessibility, activating the mic with a screen reader toggles recording in all modes. The physical volume shortcut always uses hold and release.

## What to expect

- The keyboard is a simple English QWERTY layout with numbers, symbols, shift, space and delete. The keyboard key lets you switch back to another input method.
- Tap the language name to choose directly from English, Hindi, Gujarati, automatic detection, Spanish, French, German, Italian, Portuguese, Japanese and Chinese. Recognition quality varies, especially for short or mixed-language utterances. The language selection affects speech, not the typing layout.
- The app and keyboard share **Settings**. Enter one dictionary or snippet mapping per line, for example `vox ah = Voxa` or `my closing = Kind regards, Dev`. Longer triggers win. Expansions do not trigger more substitutions. Smart formatting adds basic English filler cleanup, numeric corrections and spoken line breaks.
- In the optional Voxa keyboard, changing fields, moving the cursor, hiding the keyboard or manually typing during transcription can discard the result. Unsupported fields, including detected passwords, disable the microphone. Unknown cursor positions and unexpected scripts for Hindi and Gujarati use an explicit **Insert** step with a 30-second timeout. An editor can still ignore a request.
- The app declares microphone, notifications, foreground service and microphone foreground service permissions. The optional volume shortcut needs separate Accessibility approval. There is no network permission or analytics. It processes audio in memory. Your dictionary, snippets and preferences are saved in app-private storage. Avoid secrets. There is no persistent transcript history. The receiving app controls its own data.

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

The host checks exercised the speech engine on 16 kHz PCM and ran the formatting, on-screen gesture, restart and volume-button unit tests. APK checks included version, architecture, input method registration, signature, model checksum, permissions and 16 KB native alignment. Reboot behavior on a physical device, hardware microphone capture, thermal performance and real editor insertion still need phone testing.

Before a wider release, check these cases on at least a Pixel and a Samsung phone.

- Start with **Resume after restart** on, reboot, unlock, and check for the notification without opening Voxa. Try a short tap and then a hold. Check that an early release never starts recording later. Repeat after **Stop** and with the switch off to confirm the shortcut stays off.
- Keep the normal keyboard selected. Check both physical buttons and a short press, then leave and dismiss the dashboard and dictate in a blank note. Check the status indicator, microphone privacy indicator, notification Stop action, and that a disabled shortcut leaves volume keys alone.
- Use airplane mode before the first recording. Test both the app and keyboard, and time the first and second transcriptions.
- Select each shortcut from the app and keyboard. Reopen Voxa to verify the saved choice. Check short releases, a second tap, sliding away, a second finger, switching fields during a tap, cancellation while working and microphone denial. Hold until the 60-second limit and check that releasing during transcription keeps the result.
- Change the field or selection during transcription. Switch keyboards, lock the phone, rotate and interrupt with a call. Check that nothing is inserted into another field.
- Use a dummy password field, a regular note, a draft message and a browser text area. Verify no duplicate insertion, clipboard changes or automatic send.
- Compare Hindi, Gujarati and English against known phrases. Check names, numbers and negations separately.
