# Voxa for iPhone and iPad

This prototype has two targets. **Voxa** records up to 50 seconds in the foreground and uses Apple's on-device speech recognizer. **VoxaKeyboard** lets you type or explicitly insert a recent transcript in a supported field. Neither target needs a paid speech API. The keyboard requests no Full Access and never starts a recording.

## Build on your Mac

Use a current Xcode with the iOS 18 SDK or later, XcodeGen 2.x and an iPhone or iPad running iOS 18 or later. The project file is generated locally.

1. Open Xcode once to finish installing tools. Add your Apple Account under Xcode → Settings → Accounts. If you use Homebrew, run `brew install xcodegen`.
2. In the repository root, run the following commands. Replace the sample ID with a unique reverse-DNS identifier you control.

```sh
cd mobile/ios
echo 'VOXA_ID = com.example.myuniquevoxa' > Local.xcconfig
xcodegen generate
open Voxa.xcodeproj
```

3. Select the same signing team on **Voxa** and **VoxaKeyboard** under Signing & Capabilities. Check that both have the App Groups capability and the same group, e.g. `group.com.example.myuniquevoxa`. Register or enable that group for both targets if Xcode requests it. You can put `DEVELOPMENT_TEAM = YOURTEAMID` on a separate line in `Local.xcconfig` to preserve the team across regeneration.
4. Choose the **Voxa** scheme and your connected device. Enable Developer Mode on the device if requested, then run with **⌘R**. Personal Team provisioning is temporary, so Xcode may require a reinstall after seven days.

## Test it in Notes

1. In Settings → General → Keyboard → Keyboards → Add New Keyboard, select **Voxa**.
2. In the Voxa app, select a language and tap **Record**. Grant microphone and speech recognition permissions, then tap **Record** again. Try English (US) first. Locale and offline speech asset availability vary by device. An unsupported language stays unavailable without a network recognition fallback.
3. Speak a short sentence and tap **Stop**. Edit the transcript and tap **Send to keyboard**. For a handoff-only test, type a sentence in the transcript editor without using the microphone.
4. Switch to Notes, place the cursor in a test document, hold the globe key and select **Voxa**. Tap **Insert** within 90 seconds. This may replace the current selection. Check the text before sending anything.
5. The keyboard also supports ordinary English typing, shift, numbers, symbols, space, delete and return. Use the globe key to switch back.

## Data and limits

- Audio goes to `SFSpeechAudioBufferRecognitionRequest` with `requiresOnDeviceRecognition` enabled. Voxa creates no audio file. Losing foreground activity or receiving an audio interruption cancels recording.
- Only an explicit **Send to keyboard** writes one protected JSON file to the shared App Group. The parent directory is excluded from backup. The keyboard rejects expired data, even while iOS suspends the containing app. The containing app removes expired data when it can next run, or immediately when you tap **Clear**. The app's editable text remains in memory until cleared, replaced or terminated.
- The keyboard uses a local receipt containing only a UUID to suppress accidental repeated insertion. The app cannot acknowledge delivery because the keyboard has read-only group access. A ready timer in the app means the transfer window is open. If a destination ignored the attempt, review the field first, then send the text again from the app after expiration or clear it and make a new transfer.
- Protected fields, phone and number pads and apps blocking third-party keyboards are outside this test. The keyboard never reads the surrounding document or uses the system clipboard.
- This build exercises the explicit app-to-keyboard path. In-keyboard microphone capture, background recording, App Intents, model downloads and synchronization are outside this prototype.

## Verification

In Xcode choose the Voxa scheme and run **Product → Test**. The logic tests cover time bounds, Unicode size limits, replacement, cleanup and corruption. A simulator compile can also run from this directory after generating the project.

```sh
xcodebuild -project Voxa.xcodeproj -scheme Voxa \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

On a physical device check airplane mode with an installed language, denied permissions, an interrupted recording, cancel, stale handoffs after 90 seconds and repeated insertion attempts. Check that normal typing and keyboard switching still work with no pending transcript. Keep a harmless clipboard marker to verify it remains unchanged.

The Linux development workspace allows syntax and configuration checks. A Mac build, XCTest execution and real-device permission and keyboard tests remain necessary.
