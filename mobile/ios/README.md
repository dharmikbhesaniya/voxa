# Voxa for iPhone 0.4.0

Use your Mac, a free Apple Account and an iPhone with iOS 18 or newer. Apple requires a signature linked to your device to install this development build. The project ZIP includes the app, its keyboard, tests and the Xcode project. There is no paid speech API. This is a test build.

## Install from the project ZIP

1. Install [Xcode](https://apps.apple.com/app/xcode/id497799835) with support for your iPhone’s version of iOS. Open it once to finish installing tools. Sign in at **Xcode → Settings → Accounts**.
2. On the Mac, expand **Voxa-iPhone-0.4.0-Xcode.zip**. Keep the entire Voxa folder together. Open **Voxa.xcodeproj** inside it. No package installation or Terminal commands are needed.
3. In Xcode’s project navigator select the blue **Voxa** project. Under **Targets**, choose **Voxa → Signing & Capabilities**, check **Automatically manage signing** and choose your **Personal Team**. Repeat for **VoxaKeyboard** using the same team. Allow Xcode to register the identifiers if requested. The tests do not need a team.
4. Connect your unlocked iPhone and trust the Mac if prompted. Select the **Voxa** scheme and your iPhone in the toolbar. Press **⌘R**. If requested, turn on **Settings → Privacy & Security → Developer Mode** on iPhone, restart, confirm and run again. If your iPhone asks you to verify the developer, trust only your own Apple Account under **Settings → General → VPN & Device Management**.
5. When Voxa opens, stop the Xcode run and launch the installed app directly on your iPhone to test without the debugger. With free provisioning, expect to reconnect and press **⌘R** again after about seven days.

If you downloaded the direct ZIP and checksum together, optionally verify before expanding using the following command in the download folder. The private page’s **Prepare ZIP** option already verifies this.

```sh
shasum -a 256 -c Voxa-iPhone-0.4.0-Xcode.zip.sha256
```

### Signing help

The app and keyboard each have a bundle ID. Both use the same App Group. The supplied Config.xcconfig derives a unique ID from your team, so select your team on both targets before troubleshooting. If the ID is unavailable, create a plain text file named Local.xcconfig next to Config.xcconfig. Use a unique name in place of the example.

```xcconfig
VOXA_ID = com.example.youruniquevoxa
```

Check that **Signing & Capabilities → App Groups** shows the same group for both targets, for example **group.com.example.youruniquevoxa**. Keep the keyboard bundle ID equal to the app ID followed by **.keyboard**. Use **Try Again** after Xcode registers both identifiers. An App Group is required to pass messages between the app and keyboard. [Apple’s capability table](https://developer.apple.com/help/account/reference/supported-capabilities-ios/) and [account comparison](https://developer.apple.com/support/compare-memberships/) describe current provisioning support and limits.

## Dictate across apps

1. On iPhone open **Settings → General → Keyboard → Keyboards → Add New Keyboard → Voxa**. For live dictation, tap Voxa again and turn on **Allow Full Access**. This allows writing press and release commands to the shared folder. iOS also grants network capability. The keyboard has no networking code.
2. In Voxa, select a language. Under **Keep ready**, leave **Until stopped** selected to remove the two-minute cutoff. Tap **Start keyboard session**. If prompted, grant Microphone and Speech Recognition access and tap **Start keyboard session** again. Review the disclosure and confirm once per session.
3. Switch to Notes. Place your cursor in a blank note, hold the globe key and select **Voxa**. Press and hold the keyboard mic, wait for **Listening**, speak, then release. Keep the cursor in place until the text appears. Slide off the mic to cancel. With VoiceOver, activate the mic once to start and again to finish.
4. Try “Um, meet at five, actually six” and “one apples two pears three oranges”. Tap the sliders in Voxa to change English cleanup, corrections, lists and spoken formatting, or add literal phrases and snippets in any supported language. The **Format text with Voxa** action in Apple Shortcuts applies these rules to text you supply.
5. Tap **End** on the keyboard or **End session** in Voxa to turn off the microphone.

**The microphone stays active for the entire session**, including in the background and while the phone is locked if iOS keeps the session running. The orange indicator shows microphone use. This uses battery. For automatic shutoff, choose **2 minutes**, **5 minutes**, **15 minutes** or **1 hour** under **Keep ready**. The idle timer pauses throughout a hold and resets after it.

### Longer dictation

Keep holding the microphone through pauses. The timer next to **Listening** shows elapsed time. Both keyboard dictation and the in-app recorder can continue without a fixed speaking timer. Release the keyboard microphone or tap **Stop** in the app when you finish.

Voxa sends consecutive sections of speech to Apple’s on-device recognizer, usually splitting during a pause. When the recognizer finishes a section, Voxa temporarily holds incoming audio in memory for the next one. It applies writing preferences to the combined text once. The keyboard inserts one result on release. An error or a split in the middle of a word can affect accuracy. If you see **Check text for missing words**, Voxa used the available transcript after a recognition problem.

### Without Full Access

Leave Full Access off. In Voxa, tap **Record**, speak, then tap **Stop**. Review or edit the transcript. Tap **Send to keyboard**, switch to Notes, choose Voxa and tap **Insert** within 90 seconds. Typing a message in Voxa also works to test the transfer without recording. **Clear** removes a pending transfer. Manual insertion may replace a selection.

## iPhone limits

- The app uses Apple’s on-device speech recognizer. Language availability depends on the device and installed assets. No server recognition fallback is enabled. If recognition fails, try English (US) first. iOS can interrupt recognition. Repeated failures can end a hold. A keyboard transfer is limited to 512 KiB of UTF-8 text, and other apps may enforce smaller limits.
- Other apps receive text through the **Voxa keyboard**. iOS does not expose a global volume-button shortcut, automatic post-restart app startup or automatic input into arbitrary fields with a different keyboard selected. For quick access, assign a Shortcut using **Open App → Voxa** to a supported iPhone’s Action button.
- Voxa remembers the timeout you select. You must start a new session after a timeout, force-quit, reboot, permission loss or audio interruption. Calls and changes to connected audio devices can interrupt the session. The ordinary **Record** button works only in the foreground.
- When iOS locks access to protected data, Voxa cancels any hold and blocks keyboard commands. Timed sessions end. With **Until stopped**, if the audio session is still running, Voxa reconnects the keyboard with a fresh session ID after unlock. Commands from before the lock cannot start dictation.
- Password fields, number pads and apps blocking third-party keyboards are unsupported. The keyboard cancels a pending insertion when it detects a document, selection or text change. Some editors may ignore keyboard input. iOS provides no delivery confirmation, so Voxa never retries automatically.

## Privacy and verification

The containing app owns the microphone. During live sessions it discards audio between holds. Release and cancellation take effect after the app receives the keyboard command. A missing hold heartbeat cancels after approximately 1.5 seconds. During a hold, the temporary audio queue is limited to four seconds and cleared on cancel. Voxa writes no audio files, reads no surrounding document text and never uses the system clipboard. Phrases and preferences stay on this device.

Protected files in the App Group carry commands, temporary status and completed text. Only a stop request can be read while locked. It carries random IDs and a timestamp so it can end a delayed session without exposing text. Live results clear after acknowledgment or a short timeout. Manual transfers expire after 90 seconds. Stale files are ignored if iOS suspends the app and cleaned up when the app next runs. The keyboard retains a unique receipt for a manual transfer to avoid repeating it.

### Check on your iPhone

1. Choose **Until stopped** and start a session. Dictate in Notes, leave Voxa in the background for at least three minutes, then dictate again without reopening Voxa. Both messages should appear once.
2. Try sliding off the mic and changing fields before insertion. Neither should insert text. Lock and unlock your phone, then try a fresh hold. Check that no earlier words appear.
3. Tap **End** on the keyboard. Verify the orange microphone indicator disappears. Repeat with a two-minute idle timeout and check that the session ends after two minutes without a hold.
4. Hold for at least 90 seconds. Say a distinct phrase at the start, just after a pause and near the end. Check that no text appears before release and all three phrases appear once afterward. Try a second hold longer than the two-minute idle setting. Repeat with the in-app recorder and tap **Stop** to review.
5. Repeat in airplane mode with a supported installed language. Xcode’s **Product → Test** runs the session, transfer and writing tests. Simulator checks do not establish how your physical microphone or third-party apps behave.

## Build from the Git repository

The repository uses XcodeGen. Only these source-checkout steps require it. From the repository root on a Mac with Homebrew, run the following commands, then follow steps 3–5 above.

```sh
brew install xcodegen
cd mobile/ios
xcodegen generate
open Voxa.xcodeproj
```

The GitHub Actions workflow compiles both targets for ARM64 without personal credentials, checks the packaged identifiers, runs the simulator tests and produces the ready-to-open project. The unsigned binary archive is for inspection. Xcode signs and installs the app on your iPhone.
