import AVFoundation
import Combine
import Foundation
import Speech

/// Only the foreground app can open the mic. Cancellation invalidates outstanding callbacks.
@MainActor
final class Dictation: ObservableObject {
    enum Phase {
        case idle, permissions, listening, finishing
    }

    @Published private(set) var phase = Phase.idle
    @Published private(set) var message = "Tap Stop when you finish speaking. You can edit before inserting."
    @Published private(set) var started = Date()
    @Published private(set) var transfer: Transfer?
    @Published var text = ""
    @Published var locale = UserDefaults.standard.string(forKey: "speechLocale") ?? "en-US" {
        didSet { UserDefaults.standard.set(locale, forKey: "speechLocale") }
    }
    @Published var options = WritingPreferences.load() {
        didSet {
            do { try WritingPreferences.save(options) }
            catch { message = "Writing preferences could not be saved. Check available storage." }
        }
    }

    static let languages = Set(SFSpeechRecognizer.supportedLocales().map {
        $0.identifier.replacingOccurrences(of: "_", with: "-")
    }).union(["en-US", "en-IN", "hi-IN", "gu-IN"]).sorted {
        languageName($0).localizedCaseInsensitiveCompare(languageName($1)) == .orderedAscending
    }
    static func languageName(_ code: String) -> String {
        Locale.current.localizedString(forIdentifier: code) ?? code
    }

    var authorized: Bool {
        SFSpeechRecognizer.authorizationStatus() == .authorized && AVAudioApplication.shared.recordPermission == .granted
    }
    @Published private(set) var needsSettings = false

    private let store = TransferStore.shared
    private var sessionID: UUID?
    private var input: SpeechInput?
    private var speech: ContinuousSpeech?
    private var transferDeadline: Task<Void, Never>?

    func prepareOrRecord() {
        guard phase == .idle else { return }
        needsSettings = false
        guard SFSpeechRecognizer.authorizationStatus() == .authorized,
              AVAudioApplication.shared.recordPermission == .granted else {
            requestPermissions()
            return
        }

        let requestedLocale = Locale(identifier: locale)
        guard let recognizer = SFSpeechRecognizer(locale: requestedLocale),
              recognizer.locale.language.languageCode == requestedLocale.language.languageCode,
              recognizer.supportsOnDeviceRecognition else {
            message = "On-device recognition is unavailable for this language. Try another language."
            return
        }
        guard recognizer.isAvailable else {
            message = "Speech recognition is busy. Please try again."
            return
        }

        let id = UUID()
        let mic = SpeechInput(recognizer: recognizer, hints: Array(options.phrases.keys.sorted().prefix(80)),
                              punctuation: options.punctuation)
        let stream = ContinuousSpeech(driver: mic, locale: locale)
        do {
            try clearTransfer()
            sessionID = id
            input = mic
            speech = stream
            try mic.open(background: false)
            text = ""
            started = Date()
            message = "Listening on this device"
            phase = .listening
            stream.start(preview: { [weak self] value in
                guard let self, self.sessionID == id else { return }
                self.text = value
            }) { [weak self] outcome in
                guard let self, self.sessionID == id else { return }
                switch outcome {
                case .finished(let value, let incomplete):
                    self.text = Writing.format(value, locale: self.locale, options: self.options)
                    self.end(incomplete ? "Recognition interrupted. Review the transcript for missing words."
                        : self.text.isEmpty ? "No speech detected." : "Ready for review.")
                case .interrupted(let partial):
                    self.text = partial
                    self.end("Recognition stopped. Check the partial text or try another language.")
                }
            }
        } catch {
            end("Could not start. Check the microphone, App Group and other recording apps.")
        }
    }

    func requestPermissions() {
        guard phase == .idle else { return }
        phase = .permissions
        message = "Allow Speech Recognition and Microphone, then choose a recording mode."
        SFSpeechRecognizer.requestAuthorization { [weak self] status in
            guard status == .authorized else {
                Task { @MainActor in self?.permissionsFinished(false) }
                return
            }
            AVAudioApplication.requestRecordPermission { granted in
                Task { @MainActor in self?.permissionsFinished(granted) }
            }
        }
    }

    private func permissionsFinished(_ allowed: Bool) {
        phase = .idle
        needsSettings = !allowed
        message = allowed ? "Ready. Choose a recording mode." : "Allow Microphone and Speech Recognition in Settings."
    }

    func stop() {
        guard phase == .listening else { return }
        phase = .finishing
        message = "Finishing transcription…"
        speech?.finish()
        input?.stopMicrophone()
    }

    func cancel(_ reason: String = "Recording discarded.") {
        guard phase == .listening || phase == .finishing else { return }
        text = ""
        end(reason)
    }

    private func end(_ status: String) {
        sessionID = nil
        speech?.cancel()
        speech = nil
        input?.close()
        input = nil
        phase = .idle
        message = status
    }

    func stage() {
        guard phase == .idle else { return }
        do {
            guard let store else { throw TransferStore.Failure.unavailable }
            try clearTransfer()
            transfer = try store.stage(text)
            message = "Switch to your destination, choose the Voxa keyboard and tap Insert."
            scheduleExpiry()
        } catch TransferStore.Failure.invalidText {
            message = "Choose a nonempty passage of up to 512 KiB."
        } catch {
            message = "Could not share with the keyboard. Check both App Group entitlements."
        }
    }

    func refresh() {
        if needsSettings, SFSpeechRecognizer.authorizationStatus() == .authorized,
           AVAudioApplication.shared.recordPermission == .granted {
            permissionsFinished(true)
        }
        let wasStaged = transfer != nil
        transfer = store?.read()
        if transfer == nil {
            // iOS can suspend this app. The keyboard always checks expiry independently.
            try? clearTransfer()
            if wasStaged { message = "Keyboard handoff ended. You can share again." }
        } else {
            text = transfer?.text ?? ""
            message = "Choose the Voxa keyboard and tap Insert before the timer runs out."
            scheduleExpiry()
        }
    }

    private func scheduleExpiry() {
        transferDeadline?.cancel()
        guard let transfer else { return }
        let remaining = max(0, transfer.created.addingTimeInterval(Transfer.lifetime).timeIntervalSinceNow)
        transferDeadline = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(remaining)) } catch { return }
            guard let self, self.transfer?.id == transfer.id else { return }
            self.refresh()
        }
    }

    private func clearTransfer() throws {
        try store?.clear()
        transferDeadline?.cancel()
        transferDeadline = nil
        transfer = nil
    }

    func clear() {
        guard phase == .idle else { return }
        do {
            try clearTransfer()
            text = ""
            message = "Ready to dictate."
        } catch {
            message = "Could not clear the keyboard handoff. Try again after unlocking the phone."
        }
    }
}
