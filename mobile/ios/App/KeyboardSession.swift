import AVFoundation
import Combine
import Foundation
import Speech

/// A session is started only from the foreground with explicit consent.
/// A keyboard command cannot open the microphone or extend this deadline.
@MainActor
final class KeyboardSession: ObservableObject {
    @Published private(set) var state: LiveState?
    @Published private(set) var notice: String?
    private let store = TransferStore.shared.map { LiveStore(folder: $0.folder) }
    private var audio: LiveAudio?
    private var poll: Task<Void, Never>?
    private var seen = Set<UUID>()
    private var locale = ""
    private var options = WritingOptions()
    private var changed = ContinuousClock().now
    private var deadline = ContinuousClock().now
    private var earlyFinal: String?
    private var latest = ""

    init() {
        // A previous process cannot still own this app's audio session.
        try? store?.clear()
    }

    func begin(locale: String, options: WritingOptions) {
        guard state == nil else { return }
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
        let engine = LiveAudio(recognizer: recognizer)
        audio = engine
        do {
            try store.clear()
            try engine.open()
            let now = Date()
            let initial = LiveState(id: UUID(), expires: now.addingTimeInterval(LiveState.lifetime), updated: now,
                                    phase: .ready, request: nil, text: nil, message: nil)
            try store.writeState(initial)
            state = initial
            changed = ContinuousClock().now
            deadline = changed.advanced(by: .seconds(120))
            poll = Task { [weak self] in
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .milliseconds(120)) } catch { return }
                    guard let self else { return }
                    self.tick()
                }
            }
        } catch {
            stop("Could not start. Check microphone access and App Groups, then try again.")
        }
    }

    func stop(_ message: String = "Keyboard session ended. Microphone off.") {
        poll?.cancel()
        poll = nil
        state = nil
        audio?.close()
        audio = nil
        latest = ""
        earlyFinal = nil
        seen.removeAll()
        try? store?.clear()
        notice = message
    }

    private func publish(_ phase: LivePhase, request: UUID? = nil, text: String? = nil,
                         message: String? = nil, heartbeat: Bool = false) {
        guard let previous = state, let store else { return }
        let next = LiveState(id: previous.id, expires: previous.expires, updated: Date(),
                             phase: phase, request: request, text: text, message: message)
        guard next.isCurrent(at: Date()), ContinuousClock().now < deadline else {
            stop()
            return
        }
        do {
            try store.writeState(next)
            if !heartbeat { changed = ContinuousClock().now }
            state = next
        } catch {
            stop("Keyboard connection lost. Microphone off.")
        }
    }

    private func tick() {
        guard let current = state, let store, let audio else { return }
        let now = ContinuousClock().now
        guard now < deadline, audio.running,
              AVAudioApplication.shared.recordPermission == .granted,
              SFSpeechRecognizer.authorizationStatus() == .authorized else {
            stop()
            return
        }
        let elapsed = changed.duration(to: now)
        if current.phase == .listening && elapsed >= .seconds(50) {
            fail("50-second limit. Try a shorter message.")
            return
        }
        let command = store.readCommand()
        switch current.decision(for: command) {
        case .stop:
            stop()
            return
        case .start(let id):
            guard seen.insert(id).inserted else { break }
            latest = ""
            earlyFinal = nil
            audio.recognize(hints: Array(options.phrases.keys.sorted().prefix(80)), punctuation: options.punctuation) { [weak self] text, final, error in
                Task { @MainActor in
                    self?.receive(text, final: final, error: error, id: id)
                }
            }
            publish(.listening, request: id)
            return
        case .finish:
            audio.endInput()
            publish(.finishing, request: current.request)
            if let earlyFinal { deliver(earlyFinal) }
            return
        case .cancel, .reset:
            audio.cancel()
            latest = ""
            earlyFinal = nil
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
        if Date().timeIntervalSince(current.updated) >= 0.75 {
            publish(current.phase, request: current.request, text: current.text,
                    message: current.message, heartbeat: true)
        }
    }

    private func receive(_ transcript: String?, final: Bool, error: Bool, id: UUID) {
        guard let state, state.request == id, state.phase == .listening || state.phase == .finishing,
              earlyFinal == nil else { return }
        if let transcript { latest = transcript }
        if final {
            if state.phase == .finishing {
                deliver(latest)
            } else {
                // Never send a result before the keyboard confirms release.
                audio?.endInput()
                earlyFinal = latest
            }
        } else if error { fail("Recognition interrupted. Try again.") }
    }

    private func deliver(_ transcript: String) {
        guard let state, state.phase == .finishing, let id = state.request else { return }
        let text = Writing.format(transcript, locale: locale, options: options)
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.utf8.count <= Transfer.byteLimit else {
            fail("No usable speech. Try again.")
            return
        }
        audio?.cancel()
        latest = ""
        earlyFinal = nil
        publish(.result, request: id, text: text)
    }

    private func fail(_ message: String) {
        audio?.cancel()
        latest = ""
        earlyFinal = nil
        publish(.error, request: state?.request, message: message)
    }
}

/// The audio tap never stores audio. Outside a physical hold there is no
/// recognition request to receive the input buffers.
private final class LiveAudio {
    private let engine = AVAudioEngine()
    private let recognizer: SFSpeechRecognizer
    private let gate = NSLock()
    private var target: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var installed = false
    private var active = false
    var running: Bool { engine.isRunning }

    init(recognizer: SFSpeechRecognizer) { self.recognizer = recognizer }

    func open() throws {
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.playAndRecord, mode: .measurement, options: [.mixWithOthers, .defaultToSpeaker])
        try audio.setActive(true)
        active = true
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw Failure.noInput }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            self.gate.lock()
            self.target?.append(buffer)
            self.gate.unlock()
        }
        installed = true
        engine.prepare()
        try engine.start()
    }

    func recognize(hints: [String], punctuation: Bool, callback: @escaping (String?, Bool, Bool) -> Void) {
        cancel()
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.addsPunctuation = punctuation
        request.shouldReportPartialResults = true
        request.contextualStrings = hints
        task = recognizer.recognitionTask(with: request) { result, error in
            callback(result?.bestTranscription.formattedString, result?.isFinal == true, error != nil)
        }
        gate.lock()
        target = request
        gate.unlock()
    }

    func endInput() {
        gate.lock()
        let previous = target
        target = nil
        gate.unlock()
        previous?.endAudio()
    }

    func cancel() {
        endInput()
        task?.cancel()
        task = nil
    }

    func close() {
        cancel()
        if engine.isRunning { engine.stop() }
        if installed { engine.inputNode.removeTap(onBus: 0); installed = false }
        if active {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            active = false
        }
    }

    private enum Failure: Error { case noInput }
}
