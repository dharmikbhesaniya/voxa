import AVFoundation
import SwiftUI
import UIKit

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
    @StateObject private var session = KeyboardSession()
    @FocusState private var editing: Bool
    @State private var setup = false
    @State private var writing = false
    @State private var consent = false
    @AppStorage("keyboardTimeout") private var timeout = KeyboardTimeout.untilStopped

    private var idle: Bool { model.phase == .idle && session.state == nil }
    private var listening: Bool { model.phase == .listening }
    private var confirmation: String {
        let duration = timeout == .untilStopped
            ? "The microphone stays active in the background, even when locked, until you end the session or iOS interrupts it."
            : "The microphone stays active in the background. Voxa ends the session after " + timeout.label + " of inactivity."
        return duration + " This uses battery. Only keyboard holds are transcribed. Tap End on the keyboard or End session in Voxa to stop."
    }

    private var interrupted: String { "Recording interrupted. Start again when ready." }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if let current = session.state {
                        activeSession(current)
                    } else {
                        recorder
                        keyboard
                    }
                    transcript
                }
                .frame(maxWidth: 620)
                .padding()
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .navigationTitle("Voxa")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Label("On device", systemImage: "lock.fill")
                        .font(.caption.weight(.semibold))
                }
                ToolbarItem(placement: .topBarTrailing) {
                    if editing {
                        Button("Done") { editing = false }
                    } else {
                        Button { writing = true } label: {
                            Label("Writing preferences", systemImage: "slider.horizontal.3")
                        }.disabled(!idle)
                    }
                }
            }
            .sheet(isPresented: $setup) { KeyboardGuide() }
            .sheet(isPresented: $writing) { WritingSettings(value: $model.options) }
            .alert("Keep the microphone active?", isPresented: $consent) {
                Button("Start session") {
                    guard idle, scene == .active, model.transfer == nil else { return }
                    session.begin(locale: model.locale, options: model.options, timeout: timeout)
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(confirmation)
            }
            .onChange(of: scene, initial: true) { _, state in
                if state == .active {
                    session.dataAvailable()
                    if session.state == nil { model.refresh() }
                } else {
                    // Only a separately confirmed keyboard session can continue.
                    model.cancel(interrupted)
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataWillBecomeUnavailableNotification)) { _ in
                model.cancel(interrupted)
                session.protectData()
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
                session.dataAvailable()
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in
                interrupt()
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.mediaServicesWereResetNotification)) { _ in
                interrupt()
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { note in
                guard let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
                if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue ||
                    reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue {
                    interrupt()
                }
            }
        }
    }

    private func interrupt() {
        model.cancel(interrupted)
        if session.state != nil { session.stop(interrupted) }
    }

    private func activeSession(_ current: LiveState) -> some View {
        VStack(spacing: 18) {
            Label("Microphone active", systemImage: "mic.fill")
                .font(.headline).foregroundStyle(.orange)
            if let expires = current.expires {
                VStack(spacing: 4) {
                    Text(expires, style: .timer)
                        .font(.system(size: 48, weight: .semibold, design: .rounded))
                        .monospacedDigit().fixedSize()
                    Text("Idle time remaining").font(.caption)
                }
            } else {
                Label(current.timeout == .untilStopped ? "Ready until stopped" : "Dictation active",
                      systemImage: "waveform")
                    .font(.title2.bold()).foregroundStyle(mint)
            }
            Text("Open Notes or Messages. Hold the globe key and choose Voxa. Hold the mic until Listening appears, speak and release.")
                .multilineTextAlignment(.center)
            Text(current.timeout == .untilStopped
                 ? "The microphone stays active between holds, including when locked. Tap End on the keyboard or stop here."
                 : "The idle timer restarts after each hold. Tap End on the keyboard or stop here.")
                .multilineTextAlignment(.center).font(.footnote).foregroundStyle(.white.opacity(0.82))
            Button { session.stop() } label: {
                Label("End session", systemImage: "stop.fill")
                    .font(.headline).padding(.vertical, 7).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent).tint(mint).foregroundStyle(pine)
        }
        .padding(22).frame(maxWidth: .infinity).foregroundStyle(.white)
        .background(pine.gradient, in: RoundedRectangle(cornerRadius: 24))
    }

    private var keyboard: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack {
                Label("Dictate in other apps", systemImage: "keyboard")
                    .font(.headline)
                Spacer()
                Button("Set up") { setup = true }
                    .font(.subheadline.weight(.semibold)).disabled(!idle)
            }
            HStack {
                Text("Keep ready").font(.subheadline.weight(.medium))
                Spacer()
                Picker("Keep ready", selection: $timeout) {
                    ForEach(KeyboardTimeout.allCases, id: \.self) { choice in
                        Text(choice.label).tag(choice)
                    }
                }
                .labelsHidden().pickerStyle(.menu).disabled(!idle)
            }
            Text(timeout == .untilStopped
                 ? "Start once, then hold the mic on the Voxa keyboard in other apps. The microphone stays active until you stop it or iOS interrupts."
                 : "The microphone stays active between holds. Each new dictation resets the idle timer.")
                .font(.subheadline).foregroundStyle(.secondary)
            Button {
                editing = false
                if model.authorized { consent = true } else { model.requestPermissions() }
            } label: {
                Label("Start keyboard session", systemImage: "keyboard")
                    .frame(maxWidth: .infinity).padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent).tint(pine)
            .disabled(!idle || model.transfer != nil)
            if model.transfer != nil {
                Text("Clear the pending transfer or wait for it to expire before starting a session.")
                    .font(.footnote).foregroundStyle(.secondary)
            } else if let notice = session.notice {
                Text(notice).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(18)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20))
    }

    private var recorder: some View {
        VStack(spacing: 14) {
            Picker("Speech language", selection: $model.locale) {
                ForEach(Dictation.languages, id: \.self) { code in
                    Text(Dictation.languageName(code)).tag(code)
                }
            }
            .pickerStyle(.menu).disabled(!idle).tint(mint)
            Button {
                editing = false
                if listening { model.stop() } else { model.prepareOrRecord() }
            } label: {
                VStack(spacing: 10) {
                    HStack(spacing: 20) {
                        wave
                        Image(systemName: listening ? "stop.fill" : "mic.fill")
                            .font(.system(size: 32)).foregroundStyle(pine)
                            .frame(width: 78, height: 78)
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
            .buttonStyle(.plain).disabled(!idle && !listening)
            Text(model.message).font(.subheadline)
                .multilineTextAlignment(.center).foregroundStyle(.white.opacity(0.86))
            if listening || model.phase == .finishing {
                Button("Cancel") { model.cancel() }.tint(mint)
            } else if model.needsSettings {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }.tint(mint)
            }
        }
        .padding(20).frame(maxWidth: .infinity).foregroundStyle(.white)
        .background(pine.gradient, in: RoundedRectangle(cornerRadius: 24))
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
                .focused($editing).disabled(!idle || model.transfer != nil)
                .scrollContentBackground(.hidden).frame(minHeight: 110)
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
                    Text(staged.created.addingTimeInterval(Transfer.lifetime), style: .timer)
                        .monospacedDigit().fixedSize()
                }.font(.subheadline.weight(.medium))
            } else {
                Button {
                    editing = false
                    model.stage()
                } label: {
                    Label("Send to keyboard", systemImage: "keyboard")
                        .frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.bordered).tint(.primary)
                .disabled(!idle || model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            Text("Review first, then tap Insert on the Voxa keyboard within 90 seconds. This option works without Full Access.")
                .font(.footnote).foregroundStyle(.secondary)
        }
        .padding(18)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20))
    }
}

private struct KeyboardGuide: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                Section("Add the keyboard") {
                    Text("In Settings, go to General → Keyboard → Keyboards → Add New Keyboard, then choose Voxa.")
                    Text("For live sessions, tap Voxa in that list and turn on Allow Full Access. This lets the keyboard send press and release commands to the app. iOS also grants network capability. Voxa uses no network connection or clipboard.")
                }
                Section("Hold to talk") {
                    Text("1. Choose Until stopped to stay ready, or set an idle timer. Tap Start keyboard session. Allow microphone and speech permissions if asked, then tap again to confirm.")
                    Text("2. Open Notes and tap in your document. Hold the globe key and choose Voxa.")
                    Text("3. Hold the mic, wait for Listening, speak and release. Keep the cursor still. Slide off the mic to cancel.")
                    Text("The microphone stays active for the entire session, including in the background. This uses battery. Recognition stops when Voxa receives your release. Tap End on the keyboard or End session in Voxa to turn the microphone off.")
                    Text("Until stopped keeps the microphone active through screen locks if iOS permits. Losing access to protected data cancels any hold. Unlocking can reconnect an active session. Timed sessions end when protected data becomes unavailable.")
                }
                Section("Without Full Access") {
                    Text("Record in Voxa and tap Stop. Review your words, tap Send to keyboard, then choose Voxa in the other app and tap Insert.")
                }
                Section("Availability") {
                    Text("Recording uses an installed on-device speech language. Keep holding through pauses. Voxa joins the parts on this device and inserts them when you release. Secure fields, number pads and apps that block custom keyboards are unsupported.")
                    Text("Calls, audio changes, force-quitting or restarting your phone can end the session. Open Voxa to start again. iOS reserves the volume buttons for system controls.")
                }
            }
            .navigationTitle("Voxa keyboard")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
