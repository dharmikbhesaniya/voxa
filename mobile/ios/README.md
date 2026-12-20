# Voxa for iPhone 0.2.0

Use your Mac, a free Apple Account and an iPhone with iOS 18 or newer. Apple requires a signature linked to your device to install this development build. The project ZIP includes the app, its keyboard, tests and the Xcode project. There is no paid speech API. This is a test build.

## Install from the project ZIP

1. Install [Xcode](https://apps.apple.com/app/xcode/id497799835) with support for your iPhone’s version of iOS. Open it once to finish installing tools. Sign in at **Xcode → Settings → Accounts**.
2. On the Mac, expand **Voxa-iPhone-0.2.0-Xcode.zip**. Keep the entire Voxa folder together. Open **Voxa.xcodeproj** inside it. No package installation or Terminal commands are needed.
3. In Xcode’s project navigator select the blue **Voxa** project. Under **Targets**, choose **Voxa → Signing & Capabilities**, check **Automatically manage signing** and choose your **Personal Team**. Repeat for **VoxaKeyboard** using the same team. Allow Xcode to register the identifiers if requested. The tests do not need a team.
4. Connect your unlocked iPhone and trust the Mac if prompted. Select the **Voxa** scheme and your iPhone in the toolbar. Press **⌘R**. If requested, turn on **Settings → Privacy & Security → Developer Mode** on iPhone, restart, confirm and run again. If your iPhone asks you to verify the developer, trust only your own Apple Account under **Settings → General → VPN & Device Management**.
5. When Voxa opens, stop the Xcode run and launch the installed app directly on your iPhone to test without the debugger. With free provisioning, expect to reconnect and press **⌘R** again after about seven days.

If you downloaded the direct ZIP and checksum together, optionally verify before expanding using the following command in the download folder. The private page’s **Prepare ZIP** option already verifies this.

```sh
shasum -a 256 -c Voxa-iPhone-0.2.0-Xcode.zip.sha256
```

### Signing help

The app and keyboard each have a bundle ID. Both use the same App Group. The supplied Config.xcconfig derives a unique ID from your team, so select your team on both targets before troubleshooting. If the ID is unavailable, create a plain text file named Local.xcconfig next to Config.xcconfig. Use a unique name in place of the example.

```xcconfig
VOXA_ID = com.example.youruniquevoxa
```

Check that **Signing & Capabilities → App Groups** shows the same group for both targets, for example **group.com.example.youruniquevoxa**. Keep the keyboard bundle ID equal to the app ID followed by **.keyboard**. Use **Try Again** after Xcode registers both identifiers. An App Group is required to pass messages between the app and keyboard. [Apple’s capability table](https://developer.apple.com/help/account/reference/supported-capabilities-ios/) and [account comparison](https://developer.apple.com/support/compare-memberships/) describe current provisioning support and limits.

## Try a short message in Notes

1. On iPhone open **Settings → General → Keyboard → Keyboards → Add New Keyboard → Voxa**. For live dictation, tap Voxa again and turn on **Allow Full Access**. This allows writing press and release commands to the shared folder. iOS also grants network capability. The keyboard has no networking code.
2. In Voxa, select a language and choose **Start keyboard session**. Grant Microphone and Speech Recognition access. If asked for permissions, tap **Start keyboard session** again. Review the disclosure and confirm. The orange microphone indicator stays on for the **entire two-minute session**, even in the background. Return to Voxa and tap **End session** to stop early.
3. Switch to Notes. Place your cursor in a blank note, hold the globe key and select **Voxa**. Hold **Hold to talk**, wait for **Listening**, speak, then release. Keep the cursor in place until the text appears. Slide off the mic to cancel. With VoiceOver, activate the mic once to start and again to finish.
4. Try “Um, meet at five, actually six” and “one apples two pears three oranges”. Tap the sliders in Voxa to change English cleanup, corrections, lists and spoken formatting, or add literal phrases and snippets in any supported language. The **Format text with Voxa** action in Apple Shortcuts applies these rules to text you supply.

### Without Full Access

Leave Full Access off. In Voxa, tap **Record**, speak, then tap **Stop**. Review or edit the transcript. Tap **Send to keyboard**, switch to Notes, choose Voxa and tap **Insert** within 90 seconds. Typing a message in Voxa also works to test the transfer without recording. **Clear** removes a pending transfer. Manual insertion may replace a selection.

## iPhone limits

- The app uses Apple’s on-device speech recognizer. Language availability depends on the device and installed assets. No server recognition fallback is enabled. If recognition fails, try English (US) first. Each utterance can last up to 50 seconds.
- Other apps receive text through the **Voxa keyboard**. iOS does not expose a global volume-button shortcut, automatic post-restart app startup or automatic input into arbitrary fields with a different keyboard selected. For quick access, assign a Shortcut using **Open App → Voxa** to a supported iPhone’s Action button.
- After two minutes, force-quitting, interruptions, changing audio routes or restarting the phone, open Voxa to start another session. The ordinary recorder cancels when the app loses foreground activity.
- Password fields, number pads and apps blocking third-party keyboards are unsupported. The keyboard cancels a pending insertion when it detects a document, selection or text change. Some editors may ignore keyboard input. iOS provides no delivery confirmation, so Voxa never retries automatically.

## Privacy and verification

The containing app owns the microphone. During live sessions it discards buffers between requests. Release and cancellation take effect after the app receives the keyboard command. A missing hold heartbeat cancels after approximately 1.5 seconds. Voxa writes no audio files, reads no surrounding document text and never uses the system clipboard. Phrases and preferences stay on this device.

Protected files in the App Group carry commands, temporary status and completed text. Live results clear after acknowledgment or a short timeout. Manual transfers expire after 90 seconds. Stale files are ignored if iOS suspends the app and cleaned up when the app next runs. The keyboard retains a unique receipt for a manual transfer to avoid repeating it.

For a real-device check, try a regular sentence, cancelling with a slide, changing fields before completion and ending the session. Verify the microphone indicator goes away after ending the session. Repeat in airplane mode with a supported installed language. Under **Product → Test**, the Voxa scheme runs the session, transfer and writing tests. Simulator checks do not establish how your physical microphone or third-party apps behave.

## Build from the Git repository

The repository uses XcodeGen. Only these source-checkout steps require it. From the repository root on a Mac with Homebrew, run the following commands, then follow steps 3–5 above.

```sh
brew install xcodegen
cd mobile/ios
xcodegen generate
open Voxa.xcodeproj
```

The GitHub Actions workflow compiles both targets for ARM64 without personal credentials, checks the packaged identifiers, runs the simulator tests and produces the ready-to-open project. The unsigned binary archive is for inspection. Xcode signs and installs the app on your iPhone.
