import AVFoundation
import SwiftUI

@main
struct VoxaApp: App {
    var body: some Scene {
        WindowGroup { RecorderScreen() }
    }
}

private let pine = Color(red: 0.055, green: 0.22, blue: 0.20)
private let mint = Color(red: 0.57, green: 0.95, blue: 0.79)

private struct RecorderScreen: View {
    @Environment(\.scenePhase) private var scene
    @Environment(\.openURL) private var openURL
    @StateObject private var model = Dictation()
    @FocusState private var editing: Bool
    @State private var setup = false

    private var idle: Bool { model.phase == .idle }
    private var listening: Bool { model.phase == .listening }
    private var interrupted: String { "Recording interrupted. Start again when ready." }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    recorder
                    transcript
                    Button("Set up the Voxa keyboard") { setup = true }
                        .font(.subheadline.weight(.medium))
                        .disabled(!idle)
                }
                .frame(maxWidth: 620)
                .padding()
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .navigationTitle("Voxa")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    if editing {
                        Button("Done") { editing = false }
                    } else {
                        Label("On device", systemImage: "lock.fill")
                            .font(.caption.weight(.semibold))
                    }
                }
            }
            .sheet(isPresented: $setup) { KeyboardGuide() }
            .onChange(of: scene, initial: true) { _, state in
                if state == .active { model.refresh() } else { model.cancel(interrupted) }
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in
                model.cancel(interrupted)
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.mediaServicesWereResetNotification)) { _ in
                model.cancel(interrupted)
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { note in
                guard let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
                if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue ||
                    reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue {
                    model.cancel(interrupted)
                }
            }
        }
    }

    private var recorder: some View {
        VStack(spacing: 18) {
            Picker("Speech language", selection: $model.locale) {
                Text("English (US)").tag("en-US")
                Text("English (India)").tag("en-IN")
                Text("Hindi").tag("hi-IN")
                Text("Gujarati").tag("gu-IN")
            }
            .pickerStyle(.menu)
            .disabled(!idle)
            .tint(mint)
            Button {
                editing = false
                if listening { model.stop() } else { model.prepareOrRecord() }
            } label: {
                VStack(spacing: 12) {
                    HStack(spacing: 20) {
                        wave
                        Image(systemName: listening ? "stop.fill" : "mic.fill")
                            .font(.system(size: 34))
                            .foregroundStyle(pine)
                            .frame(width: 84, height: 84)
                            .background(listening ? Color.orange : mint, in: Circle())
                        wave.scaleEffect(x: -1)
                    }
                    if listening {
                        HStack {
                            Text("Stop")
                            Text(model.started, style: .timer).monospacedDigit().fixedSize()
                        }
                    } else {
                        Text(model.phase == .finishing ? "Processing…" : model.phase == .permissions ? "Allow access" : "Record")
                    }
                }
                .font(.title3.bold())
            }
            .buttonStyle(.plain)
            .disabled(!idle && !listening)
            Text(model.message)
                .font(.subheadline)
                .multilineTextAlignment(.center)
                .foregroundStyle(.white.opacity(0.86))
            if listening || model.phase == .finishing {
                Button("Cancel") { model.cancel() }.tint(mint)
            } else if model.needsSettings {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                .tint(mint)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity)
        .foregroundStyle(.white)
        .background(pine.gradient, in: RoundedRectangle(cornerRadius: 26))
    }

    private var wave: some View {
        Image(systemName: "waveform")
            .font(.system(size: 34))
            .symbolEffect(.variableColor.iterative, isActive: listening)
            .foregroundStyle(mint.opacity(listening ? 0.95 : 0.45))
            .accessibilityHidden(true)
    }

    private var transcript: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Transcript").font(.headline)
                Spacer()
                Button("Clear") { model.clear() }
                    .disabled(!idle || (model.text.isEmpty && model.transfer == nil))
            }
            TextEditor(text: $model.text)
                .focused($editing)
                .disabled(!idle || model.transfer != nil)
                .scrollContentBackground(.hidden)
                .frame(minHeight: 130)
                .accessibilityLabel("Transcript")
                .overlay(alignment: .topLeading) {
                    if model.text.isEmpty {
                        Text("Dictate or type a message…")
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 8).padding(.horizontal, 5)
                            .allowsHitTesting(false)
                    }
                }
            if let staged = model.transfer {
                HStack {
                    Label("Available to keyboard", systemImage: "keyboard")
                    Spacer()
                    Text(staged.created.addingTimeInterval(Transfer.lifetime), style: .timer).monospacedDigit().fixedSize()
                }
                .font(.subheadline.weight(.medium))
            } else {
                Button {
                    editing = false
                    model.stage()
                } label: {
                    Label("Send to keyboard", systemImage: "keyboard")
                        .frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .tint(pine)
                .disabled(!idle || model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            Text("Voxa shares only the text you send. Tap Insert on the Voxa keyboard within 90 seconds.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .padding(18)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 22))
    }
}

private struct KeyboardGuide: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                Section("Add the keyboard") {
                    Text("In Settings, choose General → Keyboard → Keyboards → Add New Keyboard, then choose Voxa.")
                    Text("Full Access is unnecessary. The keyboard reads only a temporary message from Voxa.")
                }
                Section("Try a sentence") {
                    Text("1. Record in Voxa and tap Stop. Review your words, then tap Send to keyboard.")
                    Text("2. Open Notes, tap in your document and hold the globe key to select Voxa.")
                    Text("3. Tap Insert. It can replace selected text. Voxa never sends your message automatically.")
                }
                Section("Privacy") {
                    Text("Recording ends when Voxa becomes inactive. Audio stays on this device. Availability depends on your installed speech languages.")
                    Text("Secure inputs and apps that block third-party keyboards use the system keyboard.")
                }
            }
            .navigationTitle("Voxa keyboard")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
