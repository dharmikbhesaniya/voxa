import Accelerate
import AVFoundation
import Foundation
import Speech

/// Keep a single tap for the lifetime of the microphone. The audio thread
/// never touches the main actor. Idle and released taps discard their input.
final class SpeechFeed {
    private let lock = NSLock()
    private var sink: ((AVAudioPCMBuffer) -> Void)?
    private var buffering = false
    private var released = false
    private var pending: [AVAudioPCMBuffer] = []
    private var bufferedSeconds = 0.0
    private var stats = AudioProgress()

    var progress: AudioProgress { lock.withLock { stats } }
    var hasPendingAudio: Bool { lock.withLock { !pending.isEmpty } }

    func install(on input: AVAudioInputNode, format: AVAudioFormat) {
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            self?.append(buffer)
        }
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        guard buffer.frameLength > 0 else { return }
        lock.withLock {
            if let sink {
                measure(buffer)
                sink(buffer)
            } else if buffering && !stats.overflow {
                let duration = Double(buffer.frameLength) / buffer.format.sampleRate
                guard bufferedSeconds + duration <= 4.000001, let copy = Self.copy(buffer) else {
                    stats.overflow = true
                    return
                }
                pending.append(copy)
                bufferedSeconds += duration
            }
        }
    }

    /// Only the handoff between recognizers needs a private copy. The tap
    /// may reuse the backing memory as soon as the callback returns.
    private static func copy(_ source: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard let copy = AVAudioPCMBuffer(pcmFormat: source.format, frameCapacity: source.frameLength) else {
            return nil
        }
        copy.frameLength = source.frameLength
        let input = UnsafeMutableAudioBufferListPointer(source.mutableAudioBufferList)
        let output = UnsafeMutableAudioBufferListPointer(copy.mutableAudioBufferList)
        guard input.count == output.count else { return nil }
        for i in input.indices {
            // A tap can supply a partly filled buffer. The copy has exactly
            // frameLength frames, even if the source's capacity is larger.
            guard input[i].mDataByteSize >= output[i].mDataByteSize,
                  let src = input[i].mData, let dest = output[i].mData else { return nil }
            memcpy(dest, src, Int(output[i].mDataByteSize))
        }
        return copy
    }

    private func measure(_ buffer: AVAudioPCMBuffer) {
        let duration = Double(buffer.frameLength) / buffer.format.sampleRate
        stats.seconds += duration
        guard let channels = buffer.floatChannelData else { stats.quiet = 0; return }
        for i in 0..<Int(buffer.format.channelCount) {
            var rms: Float = 0
            vDSP_rmsqv(channels[i], buffer.stride, &rms, vDSP_Length(buffer.frameLength))
            if rms >= 0.008 { stats.quiet = 0; return } // Approximately −42 dBFS.
        }
        stats.quiet += duration
    }

    func seal(buffering: Bool) {
        lock.withLock {
            sink = nil
            if !buffering { released = true }
            self.buffering = buffering && !released
        }
    }

    // Create the tap's sink outside of the UI actor.
    func attach(_ request: SFSpeechAudioBufferRecognitionRequest) {
        start { request.append($0) }
    }

    func start(_ receive: @escaping (AVAudioPCMBuffer) -> Void) {
        lock.withLock {
            stats.seconds = 0
            stats.quiet = 0
            for buffer in pending {
                measure(buffer)
                receive(buffer)
            }
            pending.removeAll()
            bufferedSeconds = 0
            buffering = false
            // A release during rollover can drain the tail but must never
            // reopen the live input, even briefly.
            if !released { sink = receive }
        }
    }

    func cancel() {
        lock.withLock {
            sink = nil
            buffering = false
            released = false
            pending.removeAll()
            bufferedSeconds = 0
            stats = AudioProgress()
        }
    }
}

@MainActor
final class SpeechInput: SpeechDriver {
    private let engine = AVAudioEngine()
    private let feed = SpeechFeed()
    private let recognizer: SFSpeechRecognizer
    private let hints: [String]
    private let punctuation: Bool
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var active = false
    private var installed = false

    var progress: AudioProgress { feed.progress }
    var hasPendingAudio: Bool { feed.hasPendingAudio }
    var running: Bool { engine.isRunning }

    init(recognizer: SFSpeechRecognizer, hints: [String], punctuation: Bool) {
        self.recognizer = recognizer
        self.hints = hints
        self.punctuation = punctuation
    }

    func open(background: Bool) throws {
        let audio = AVAudioSession.sharedInstance()
        if background {
            try audio.setCategory(.playAndRecord, mode: .measurement, options: [.mixWithOthers, .defaultToSpeaker])
        } else {
            try audio.setCategory(.record, mode: .measurement)
        }
        try audio.setActive(true)
        active = true
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw Failure.noInput }
        feed.install(on: input, format: format)
        installed = true
        engine.prepare()
        try engine.start()
    }

    func start(_ receive: @escaping @MainActor (SpeechEvent) -> Void) {
        // Apple can finish a request before we ask it to. Switch to the
        // short in-memory queue before retiring the previous task.
        seal(buffering: true)
        task?.cancel()
        let next = SFSpeechAudioBufferRecognitionRequest()
        next.requiresOnDeviceRecognition = true
        next.shouldReportPartialResults = true
        next.addsPunctuation = punctuation
        next.contextualStrings = hints
        request = next
        task = recognizer.recognitionTask(with: next, resultHandler: Self.handler(receive))
        feed.attach(next)
    }

    // Callbacks are tagged by the controller with their request generation.
    private nonisolated static func handler(_ receive: @escaping @MainActor (SpeechEvent) -> Void)
        -> (SFSpeechRecognitionResult?, Error?) -> Void {
        { result, error in
            let event: SpeechEvent
            if let result, result.isFinal {
                event = .final(result.bestTranscription.formattedString)
            } else if let error {
                event = (error as NSError).code == 1110 ? .silence : .failure
            } else if let result {
                event = .partial(result.bestTranscription.formattedString)
            } else {
                return
            }
            DispatchQueue.main.async { receive(event) }
        }
    }

    func seal(buffering: Bool) {
        feed.seal(buffering: buffering)
        request?.endAudio()
        request = nil
    }

    func cancel() {
        feed.cancel()
        request?.endAudio()
        request = nil
        task?.cancel()
        task = nil
    }

    func stopMicrophone() {
        if engine.isRunning { engine.stop() }
        if installed { engine.inputNode.removeTap(onBus: 0); installed = false }
        if active {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            active = false
        }
    }

    func close() {
        cancel()
        stopMicrophone()
    }

    private enum Failure: Error { case noInput }
}
