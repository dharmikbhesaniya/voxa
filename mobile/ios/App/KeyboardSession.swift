import AVFoundation
import Combine
import Foundation
import Speech
import UIKit
import Darwin

/// A session is started only from the foreground with explicit consent.
/// A keyboard command cannot open the microphone or change the timeout.
@MainActor
final class KeyboardSession: ObservableObject {
    @Published private(set) var state: LiveState?
    @Published private(set) var notice: String?
    private let store = TransferStore.shared.map { LiveStore(folder: $0.folder) }
    private var audio: SpeechInput?
    private var speech: ContinuousSpeech?
    private var poll: Task<Void, Never>?
    private var seen = [UUID]()
    private var directoryEvents: DispatchSourceFileSystemObject?
    private var paused = false
    private var observedLock = false
    private var locale = ""
    private var options = WritingOptions()
    private var changed = ContinuousClock().now
    private var timer = SessionTimer(.untilStopped)

    init() {
        // A previous process cannot still own this app's audio session.
        try? store?.clear()
    }

    func begin(locale: String, options: WritingOptions, timeout: KeyboardTimeout) {
        guard state == nil, UIApplication.shared.applicationState == .active,
              UIApplication.shared.isProtectedDataAvailable else { return }
        notice = nil
        guard let store else {
            notice = "Check that the app and keyboard have the same App Group in Xcode."
            return
        }
        guard SFSpeechRecognizer.authorizationStatus() == .authorized,
              AVAudioApplication.shared.recordPermission == .granted else {
            notice = "Allow microphone and speech recognition first."
            return
        }
        let language = Locale(identifier: locale)
        guard let recognizer = SFSpeechRecognizer(locale: language),
              recognizer.locale.language.languageCode == language.language.languageCode,
              recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else {
            notice = "On-device speech is unavailable. Try another installed language."
            return
        }

        self.locale = locale
        self.options = options
        seen.removeAll()
        let engine = SpeechInput(recognizer: recognizer, hints: Array(options.phrases.keys.sorted().prefix(80)),
                                 punctuation: options.punctuation)
        speech = ContinuousSpeech(driver: engine, locale: locale)
        audio = engine
        do {
            try store.clear()
            try engine.open(background: true)
            timer = SessionTimer(timeout)
            try establishConnection(store)
            watchCommands(in: store.folder)
            poll = Task { [weak self] in
                while !Task.isCancelled {
                    guard let delay = self?.pollDelay else { return }
                    do { try await Task.sleep(for: delay) } catch { return }
                    guard !Task.isCancelled else { return }
                    self?.tick()
                }
            }
        } catch {
            stop("Could not start. Check microphone access and App Groups, then try again.")
        }
    }

    private func establishConnection(_ store: LiveStore) throws {
        let initial = LiveState(id: UUID(), timeout: timer.timeout, expires: timer.expires,
                                updated: Date(), phase: .ready, request: nil, text: nil, message: nil)
        try store.writeState(initial)
        seen.removeAll()
        changed = ContinuousClock().now
        paused = false
        observedLock = false
        state = initial
    }

    // Atomic renames in the group directory wake the host promptly. In standby
    // the slower poll checks permissions and covers coalesced filesystem events.
    private func watchCommands(in folder: URL) {
        let fd = Darwin.open(folder.path, O_EVTONLY)
        guard fd >= 0 else { return }
        let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: .write, queue: .main)
        source.setCancelHandler { Darwin.close(fd) }
        source.setEventHandler { [weak self] in
            Task { @MainActor in self?.tick() }
        }
        directoryEvents = source
        source.resume()
    }

    private var pollDelay: Duration {
        if paused { return .seconds(2) }
        if state?.phase == .ready, directoryEvents != nil { return .milliseconds(850) }
        return .milliseconds(120)
    }

    private var authorized: Bool {
        AVAudioApplication.shared.recordPermission == .granted &&
        SFSpeechRecognizer.authorizationStatus() == .authorized
    }

    // In untimed mode keep only the already-open audio engine. No recognition
    // request or readable handoff should survive the protected-data boundary.
    func protectData() {
        guard let current = state, !paused else { return }
        guard current.timeout == .untilStopped else {
            stop("Session ended when the phone locked. Microphone off.")
            return
        }
        guard store?.endRequest(for: current.id) == nil else { stop(); return }
        paused = true
        observedLock = !UIApplication.shared.isProtectedDataAvailable
        speech?.cancel()
        seen.removeAll()
        try? store?.clear(preserveEnd: true)
        state = LiveState(id: current.id, timeout: .untilStopped, expires: nil, updated: Date(),
                          phase: .ready, request: nil, text: nil, message: nil)
    }

    func dataAvailable() {
        guard paused, let current = state, UIApplication.shared.isProtectedDataAvailable else { return }
        reconnect(current)
    }

    private func reconnect(_ current: LiveState) {
        guard let store, authorized, audio?.running == true,
              store.endRequest(for: current.id) == nil else { stop(); return }
        do {
            try store.clear(preserveEnd: true)
            // The old keyboard instance and any delayed callback lose their IDs.
            try establishConnection(store)
        } catch {
            stop("Could not reconnect the keyboard. Microphone off.")
        }
    }

    func stop(_ message: String = "Keyboard session ended. Microphone off.") {
        poll?.cancel()
        poll = nil
        directoryEvents?.cancel()
        directoryEvents = nil
        paused = false
        state = nil
        speech?.cancel()
        speech = nil
        audio?.close()
        audio = nil
        seen.removeAll()
        try? store?.clear()
        notice = message
    }

    private func publish(_ phase: LivePhase, request: UUID? = nil, text: String? = nil,
                         message: String? = nil, heartbeat: Bool = false) {
        guard !paused, let previous = state, let store else { return }
        let now = Date()
        let instant = ContinuousClock().now
        guard !timer.hasExpired(at: now, instant: instant) else { stop(); return }
        if !heartbeat { timer.transition(to: phase, at: now, instant: instant) }
        let next = LiveState(id: previous.id, timeout: timer.timeout, expires: timer.expires,
                             updated: now, phase: phase, request: request, text: text, message: message)
        do {
            try store.writeState(next)
            if !heartbeat { changed = instant }
            state = next
        } catch {
            if !UIApplication.shared.isProtectedDataAvailable { protectData() }
            else { stop("Keyboard connection lost. Microphone off.") }
        }
    }

    private func tick() {
        guard let current = state, let store, let audio, let speech else { return }
        let now = ContinuousClock().now
        guard audio.running, authorized else { stop(); return }
        if paused {
            if store.endRequest(for: current.id) != nil { stop(); return }
            // A will-lock event can precede protection. Only recover on a
            // confirmed unlock, even if iOS coalesces the availability event.
            if !UIApplication.shared.isProtectedDataAvailable { observedLock = true }
            else if observedLock { dataAvailable() }
            return
        }
        guard UIApplication.shared.isProtectedDataAvailable else { protectData(); return }
        if current.needsFreshConnection() {
            reconnect(current)
            return
        }
        guard !timer.hasExpired(instant: now) else {
            stop("Idle timeout reached. Microphone off.")
            return
        }
        let elapsed = changed.duration(to: now)
        let command = store.readCommand(for: current.id)
        switch current.decision(for: command) {
        case .stop:
            stop()
            return
        case .start(let id):
            guard !seen.contains(id) else { break }
            // Retain only recent IDs, even if dictation stays enabled all day.
            if seen.count == 32 { seen.removeFirst() }
            seen.append(id)
            speech.start { [weak self] outcome in
                self?.receive(outcome, session: current.id, request: id)
            }
            publish(.listening, request: id)
            return
        case .finish:
            publish(.finishing, request: current.request)
            speech.finish()
            return
        case .cancel, .reset:
            speech.cancel()
            publish(.ready)
            return
        case .wait: break
        }

        switch current.phase {
        case .finishing where elapsed >= .seconds(8):
            fail("Timed out. Try again.")
            return
        case .error where elapsed >= .seconds(2), .result where elapsed >= .seconds(6):
            publish(.ready)
            return
        default: break
        }
        if Date().timeIntervalSince(current.updated) >= current.refreshInterval {
            publish(current.phase, request: current.request, text: current.text,
                    message: current.message, heartbeat: true)
        }
    }

    private func receive(_ outcome: ContinuousSpeech.Outcome, session: UUID, request: UUID) {
        guard !paused, UIApplication.shared.isProtectedDataAvailable,
              let state, state.id == session, state.request == request,
              state.phase == .listening || state.phase == .finishing else { return }
        guard case .finished(let transcript, let incomplete) = outcome, state.phase == .finishing else {
            fail("Recognition interrupted. Try again.")
            return
        }
        let text = Writing.format(transcript, locale: locale, options: options)
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            fail(incomplete ? "Recognition interrupted. Try again." : "No speech detected.")
            return
        }
        guard text.utf8.count <= Transfer.byteLimit else {
            fail("Text exceeds the keyboard’s 512 KiB limit.")
            return
        }
        publish(.result, request: request, text: text,
                message: incomplete ? "Check text for missing words" : nil)
    }

    private func fail(_ message: String) {
        speech?.cancel()
        publish(.error, request: state?.request, message: message)
    }
}
