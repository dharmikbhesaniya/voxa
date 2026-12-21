import AVFoundation
import CoreAudio
import Foundation
import Darwin

// Bot-free macOS 14.2+ CoreAudio Process Tap helper.
// Captures system audio (excluding own PID), resamples to 16 kHz mono Float32 PCM,
// and streams raw little-endian Float32 samples to stdout. Writes nothing to disk.

@available(macOS 14.2, *)
final class LoopbackCapture {
    private var tapID = AudioObjectID(kAudioObjectUnknown)
    private var aggregateID = AudioObjectID(kAudioObjectUnknown)
    private var ioProcID: AudioDeviceIOProcID?
    private var sampleRate: Double = 48000.0
    private var resamplePhase: Double = 0.0
    private let targetRate: Double = 16000.0
    private let writer = DispatchQueue(label: "voxa.loopback.pcm", qos: .userInitiated)
    private let slots = DispatchSemaphore(value: 128)

    func start(excludePID: pid_t) {
        // Resolve own process object so our own audio cues never loop back into meeting notes.
        var excluded: [AudioObjectID] = []
        var pid = excludePID
        var translateAddr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var procObj = AudioObjectID(kAudioObjectUnknown)
        var propSize = UInt32(MemoryLayout<AudioObjectID>.size)
        if AudioObjectGetPropertyData(
            AudioObjectID(kAudioObjectSystemObject),
            &translateAddr,
            UInt32(MemoryLayout<pid_t>.size),
            &pid,
            &propSize,
            &procObj
        ) == noErr && procObj != AudioObjectID(kAudioObjectUnknown) {
            excluded.append(procObj)
        }

        let tapDesc = CATapDescription(monoGlobalTapButExcludeProcesses: excluded)
        tapDesc.name = "Voxa Local Meeting Audio"
        tapDesc.isPrivate = true
        tapDesc.muteBehavior = .unmuted

        var err = AudioHardwareCreateProcessTap(tapDesc, &tapID)
        guard err == noErr else {
            fputs("ERROR: AudioHardwareCreateProcessTap failed (\(err))\n", stderr)
            exit(2)
        }

        // Get tap UID to attach to a private aggregate device.
        var uidRef: CFString?
        var uidAddr = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyUID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var uidSize = UInt32(MemoryLayout<CFString?>.size)
        err = withUnsafeMutablePointer(to: &uidRef) { ptr in
            AudioObjectGetPropertyData(tapID, &uidAddr, 0, nil, &uidSize, ptr)
        }
        guard err == noErr, let tapUID = uidRef as String? else {
            cleanup()
            fputs("ERROR: Could not read tap UID (\(err))\n", stderr)
            exit(3)
        }

        // Read tap format for sample rate.
        var asbd = AudioStreamBasicDescription()
        var asbdSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        var fmtAddr = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyFormat,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectGetPropertyData(tapID, &fmtAddr, 0, nil, &asbdSize, &asbd) == noErr,
           asbd.mSampleRate > 0 {
            sampleRate = asbd.mSampleRate
        }

        let aggUID = "io.github.dharmikbhesaniya.voxalocal.tap.\(UUID().uuidString)"
        let desc: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Voxa Loopback",
            kAudioAggregateDeviceUIDKey: aggUID,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [
                [
                    kAudioSubTapUIDKey: tapUID,
                    kAudioSubTapDriftCompensationKey: true,
                ]
            ],
        ]
        err = AudioHardwareCreateAggregateDevice(desc as CFDictionary, &aggregateID)
        guard err == noErr else {
            cleanup()
            fputs("ERROR: AudioHardwareCreateAggregateDevice failed (\(err))\n", stderr)
            exit(4)
        }

        // Re-read aggregate device nominal rate if available.
        var nominalRate: Float64 = 0
        var rateSize = UInt32(MemoryLayout<Float64>.size)
        var rateAddr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyNominalSampleRate,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectGetPropertyData(aggregateID, &rateAddr, 0, nil, &rateSize, &nominalRate) == noErr,
           nominalRate > 0 {
            sampleRate = nominalRate
        }

        let queue = DispatchQueue(label: "voxa.loopback.io", qos: .userInteractive)
        err = AudioDeviceCreateIOProcIDWithBlock(&ioProcID, aggregateID, queue) {
            [weak self] _, inInputData, _, _, _ in
            self?.processBuffer(inInputData)
        }
        guard err == noErr, let proc = ioProcID else {
            cleanup()
            fputs("ERROR: AudioDeviceCreateIOProcIDWithBlock failed (\(err))\n", stderr)
            exit(5)
        }

        err = AudioDeviceStart(aggregateID, proc)
        guard err == noErr else {
            cleanup()
            fputs("ERROR: AudioDeviceStart failed (\(err))\n", stderr)
            exit(6)
        }
        fputs("READY:\(Int(sampleRate))\n", stderr)
    }

    private func processBuffer(_ listPtr: UnsafePointer<AudioBufferList>) {
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: listPtr))
        guard let first = buffers.first, let rawData = first.mData, first.mDataByteSize > 0 else { return }
        let channels = max(1, Int(first.mNumberChannels))
        let totalFloats = Int(first.mDataByteSize) / MemoryLayout<Float>.size
        let frameCount = totalFloats / channels
        if frameCount <= 0 { return }

        let samples = rawData.bindMemory(to: Float.self, capacity: totalFloats)
        let step = sampleRate / targetRate
        var out: [Float] = []
        out.reserveCapacity(Int(Double(frameCount) / step) + 2)

        var pos = resamplePhase
        while Int(pos) < frameCount {
            let idx = Int(pos)
            var mono: Float = 0
            for ch in 0..<channels {
                mono += samples[idx * channels + ch]
            }
            mono /= Float(channels)
            if mono.isFinite {
                out.append(max(-1.0, min(1.0, mono)))
            } else {
                out.append(0)
            }
            pos += step
        }
        resamplePhase = pos - Double(frameCount)
        // Keep system IO off the audio queue. A partial write must resume at
        // the next byte, never the next frame. Bound both backlog and stall.
        guard !out.isEmpty else { return }
        guard slots.wait(timeout: .now()) == .success else { _exit(7) }
        writer.async { [out, slots] in
            defer { slots.signal() }
            out.withUnsafeBytes { data in
                guard let bytes = data.baseAddress else { return }
                var offset = 0
                var retries = 0
                while offset < data.count {
                    let count = Darwin.write(STDOUT_FILENO, bytes.advanced(by: offset), data.count - offset)
                    if count > 0 {
                        offset += count
                        retries = 0
                    } else if count == -1 && errno == EINTR {
                        continue
                    } else if count == -1 && errno == EAGAIN && retries < 100 {
                        retries += 1
                        usleep(2_000)
                    } else {
                        _exit(7)
                    }
                }
            }
        }
    }

    func cleanup() {
        if let proc = ioProcID, aggregateID != AudioObjectID(kAudioObjectUnknown) {
            AudioDeviceStop(aggregateID, proc)
            AudioDeviceDestroyIOProcID(aggregateID, proc)
            ioProcID = nil
        }
        if aggregateID != AudioObjectID(kAudioObjectUnknown) {
            AudioHardwareDestroyAggregateDevice(aggregateID)
            aggregateID = AudioObjectID(kAudioObjectUnknown)
        }
        if tapID != AudioObjectID(kAudioObjectUnknown) {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = AudioObjectID(kAudioObjectUnknown)
        }
    }
}

guard #available(macOS 14.2, *) else {
    fputs("ERROR: macOS 14.2 or newer is required for CoreAudio system audio capture.\n", stderr)
    exit(1)
}

let excludePID: pid_t = CommandLine.arguments.count > 1 ? (pid_t(CommandLine.arguments[1]) ?? getppid()) : getppid()
guard excludePID > 1, getppid() == excludePID else { exit(1) }
let flags = fcntl(STDOUT_FILENO, F_GETFL)
guard flags >= 0, fcntl(STDOUT_FILENO, F_SETFL, flags | O_NONBLOCK) >= 0 else { exit(1) }

// Even if Electron crashes before sending SIGTERM or while a permission
// prompt blocks the main queue, never leave a detached system audio tap.
let parentWatch = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
parentWatch.schedule(deadline: .now(), repeating: .seconds(1))
parentWatch.setEventHandler {
    if getppid() != excludePID { _exit(1) }
}
parentWatch.resume()

let capture = LoopbackCapture()
let stop: () -> Void = {
    capture.cleanup()
    exit(0)
}
signal(SIGTERM, SIG_IGN)
signal(SIGINT, SIG_IGN)
let termSrc = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termSrc.setEventHandler(handler: stop)
termSrc.resume()
let intSrc = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
intSrc.setEventHandler(handler: stop)
intSrc.resume()

capture.start(excludePID: excludePID)
dispatchMain()
