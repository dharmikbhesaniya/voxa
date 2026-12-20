import UIKit

/// The containing app owns the microphone. The keyboard shares only session
/// commands, never document identifiers, typed keys or surrounding text.
final class KeyboardViewController: UIInputViewController {
    private let rows = UIStackView()
    private let insert = UIButton(type: .system)
    private let state = UILabel()
    private let globe = UIButton(type: .system)
    private let store = TransferStore.shared
    private lazy var liveStore = store.map { LiveStore(folder: $0.folder) }
    private let mic = HoldButton(frame: .zero)
    private let end = UIButton(type: .system)
    private var displayedSession: UUID?
    private var ending: UUID?
    private var visible = false
    private var pending: Hold?
    private var notice: (String, Date)?
    private var shift = false
    private var symbols = false
    private var more = false
    private var ready: UUID?
    private var destination: UUID?
    private var lastAttempt: UUID?
    private var expiry: Timer?
    private let pine = UIColor(red: 0.055, green: 0.22, blue: 0.20, alpha: 1)
    private let mint = UIColor(red: 0.57, green: 0.95, blue: 0.79, alpha: 1)

    // Never persist a live insertion target. Only the instance that started
    // a hold may finish it, even if iOS re-creates an identical keyboard.
    private struct Hold {
        let session: UUID
        let document: UUID
        let accessibleToggle: Bool
        let id = UUID()
        let started = ContinuousClock().now
        var heartbeat = ContinuousClock().now
        var acknowledged = false
        var released: ContinuousClock.Instant?
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let banner = stack()
        banner.backgroundColor = pine
        banner.layer.cornerRadius = 10
        banner.isLayoutMarginsRelativeArrangement = true
        banner.directionalLayoutMargins = .init(top: 2, leading: 12, bottom: 2, trailing: 4)
        state.font = .systemFont(ofSize: 13, weight: .medium)
        state.textColor = .white
        state.adjustsFontSizeToFitWidth = true
        state.minimumScaleFactor = 0.78
        state.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        state.accessibilityTraits.insert(.updatesFrequently)
        banner.addArrangedSubview(state)
        insert.setTitle("Insert", for: .normal)
        insert.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        insert.setTitleColor(pine, for: .normal)
        insert.backgroundColor = mint
        insert.layer.cornerRadius = 7
        let insertWidth = insert.widthAnchor.constraint(equalToConstant: 83)
        insertWidth.priority = .defaultHigh
        insertWidth.isActive = true
        insert.isHidden = true
        insert.addTarget(self, action: #selector(insertTransfer), for: .touchUpInside)
        banner.addArrangedSubview(insert)

        mic.layer.cornerRadius = 9
        mic.titleLabel?.font = .systemFont(ofSize: 14, weight: .bold)
        mic.tintColor = pine
        mic.setTitleColor(pine, for: .normal)
        mic.setImage(UIImage(systemName: "mic.fill"), for: .normal)
        mic.isHidden = true
        mic.isExclusiveTouch = true
        let micWidth = mic.widthAnchor.constraint(equalToConstant: 120)
        micWidth.priority = .defaultHigh
        micWidth.isActive = true
        mic.addTarget(self, action: #selector(beginHold), for: .touchDown)
        mic.addTarget(self, action: #selector(releaseHold), for: .touchUpInside)
        mic.addTarget(self, action: #selector(abandonHold), for: [.touchDragExit, .touchUpOutside, .touchCancel])
        mic.activate = { [weak self] in
            guard let self else { return }
            if self.pending == nil { self.start(accessibleToggle: true) } else { self.releaseHold() }
        }
        banner.addArrangedSubview(mic)

        end.setTitle("End", for: .normal)
        end.setTitleColor(.white, for: .normal)
        end.titleLabel?.font = .systemFont(ofSize: 14, weight: .semibold)
        end.backgroundColor = .white.withAlphaComponent(0.14)
        end.layer.cornerRadius = 9
        end.accessibilityLabel = "End keyboard session"
        end.accessibilityHint = "Stops the microphone and discards any pending dictation."
        end.isHidden = true
        end.isExclusiveTouch = true
        let endWidth = end.widthAnchor.constraint(equalToConstant: 52)
        endWidth.priority = .defaultHigh
        endWidth.isActive = true
        end.addTarget(self, action: #selector(endSession), for: .touchUpInside)
        banner.addArrangedSubview(end)

        rows.axis = .vertical
        rows.distribution = .fillEqually
        rows.spacing = 5
        let container = UIStackView(arrangedSubviews: [banner, rows])
        container.translatesAutoresizingMaskIntoConstraints = false
        container.axis = .vertical
        container.spacing = 5
        view.addSubview(container)
        let edges = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            container.leadingAnchor.constraint(equalTo: edges.leadingAnchor, constant: 4),
            container.trailingAnchor.constraint(equalTo: edges.trailingAnchor, constant: -4),
            container.topAnchor.constraint(equalTo: edges.topAnchor, constant: 5),
            container.bottomAnchor.constraint(equalTo: edges.bottomAnchor, constant: -5),
            banner.heightAnchor.constraint(equalToConstant: 48)
        ])

        style(globe, special: true)
        globe.setImage(UIImage(systemName: "globe"), for: .normal)
        let width = globe.widthAnchor.constraint(equalToConstant: 44)
        width.priority = .defaultHigh
        width.isActive = true
        globe.accessibilityLabel = "Next keyboard"
        globe.addTarget(self, action: #selector(switchingKeyboard), for: .touchDown)
        globe.addTarget(self, action: #selector(handleInputModeList(from:with:)), for: .allTouchEvents)
        renderKeys()
    }

    override func viewWillLayoutSubviews() {
        super.viewWillLayoutSubviews()
        globe.isHidden = !needsInputModeSwitchKey
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        visible = true
        refresh()
        scheduleRefresh()
    }

    private func scheduleRefresh() {
        expiry?.invalidate()
        guard visible else { return }
        let timer = Timer(timeInterval: pending == nil ? 0.8 : 0.12, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refresh() }
        }
        // A normal scheduled timer can pause during touch tracking.
        RunLoop.main.add(timer, forMode: .common)
        expiry = timer
    }

    override func viewWillDisappear(_ animated: Bool) {
        visible = false
        cancelHold()
        expiry?.invalidate()
        expiry = nil
        notice = nil
        ready = nil
        destination = nil
        insert.isHidden = true
        mic.isHidden = true
        end.isHidden = true
        displayedSession = nil
        super.viewWillDisappear(animated)
    }

    override func textWillChange(_ textInput: UITextInput?) {
        cancelHold()
        super.textWillChange(textInput)
    }

    override func textDidChange(_ textInput: UITextInput?) {
        cancelHold()
        super.textDidChange(textInput)
        refresh()
    }

    override func selectionWillChange(_ textInput: UITextInput?) {
        cancelHold()
        super.selectionWillChange(textInput)
    }

    override func selectionDidChange(_ textInput: UITextInput?) {
        cancelHold()
        super.selectionDidChange(textInput)
        refresh()
    }

    private var supported: Bool {
        guard textDocumentProxy.isSecureTextEntry != true else { return false }
        switch textDocumentProxy.keyboardType {
        case .phonePad, .namePhonePad, .numberPad, .decimalPad, .asciiCapableNumberPad: return false
        default: break
        }
        if let purpose = textDocumentProxy.textContentType ?? nil,
           [UITextContentType.password, .newPassword, .oneTimeCode, .creditCardNumber].contains(purpose) {
            return false
        }
        return true
    }

    private func status(_ label: String, in live: LiveState) -> String {
        guard let expires = live.expires else { return label }
        let seconds = max(0, Int(ceil(expires.timeIntervalSinceNow)))
        let remaining: String
        switch seconds {
        case 0..<60: remaining = "\(seconds)s"
        case 60..<3600: remaining = String(format: "%d:%02d", seconds / 60, seconds % 60)
        default: remaining = "\(seconds / 3600)h"
        }
        return "\(label) · \(remaining)"
    }

    private func stopPending(for id: UUID) -> Bool {
        guard let command = liveStore?.readCommand() else { return false }
        return command.session == id && command.action == .endSession
    }

    @objc private func endSession() {
        guard visible, view.window != nil, hasFullAccess, !end.isHidden,
              let liveStore, let live = liveStore.readState(), live.id == displayedSession else {
            refresh()
            return
        }
        // Invalidate the local insertion capability before hiding the mic.
        // A delayed touch cancellation must never overwrite the stop command.
        pending = nil
        mic.isHidden = true
        notice = nil
        scheduleRefresh()
        do {
            try liveStore.writeCommand(LiveCommand(session: live.id, request: UUID(),
                                                   action: .endSession, updated: Date()))
            ending = live.id
            end.isEnabled = false
            state.text = "Ending session…"
        } catch {
            notice = ("End failed. Stop in Voxa.", Date().addingTimeInterval(3))
            state.text = notice?.0
        }
    }

    private func refresh() {
        guard visible, viewIfLoaded?.window != nil else {
            cancelHold()
            return
        }
        let live = liveStore?.readState()
        // Latch the displayed ID during a tap so it cannot end a newer session.
        if !end.isTracking { displayedSession = hasFullAccess ? live?.id : nil }
        end.isHidden = !hasFullAccess || live == nil
        if let live, hasFullAccess, stopPending(for: live.id) {
            if pending != nil {
                pending = nil
                scheduleRefresh()
            }
            ending = live.id
            end.isEnabled = false
            mic.isHidden = true
            insert.isHidden = true
            state.text = "Ending session…"
            return
        }
        end.isEnabled = true
        if let ending {
            self.ending = nil
            if live?.id == ending {
                notice = ("Still active. Try End again.", Date().addingTimeInterval(3))
            }
        }
        if let hold = pending {
            guard let live, supported, hasFullAccess, live.id == hold.session,
                  textDocumentProxy.documentIdentifier == hold.document else {
                cancelHold()
                return
            }
            update(hold, live)
            return
        }
        ready = nil
        destination = nil
        insert.isHidden = true
        if let (message, deadline) = notice, deadline > Date() {
            mic.isHidden = true
            state.text = message
            return
        }
        state.text = "Voxa  •  Start a session in the app"
        guard supported else {
            mic.isHidden = true
            state.text = "Voxa  •  Insertion unavailable"
            return
        }
        if let live, hasFullAccess {
            if live.phase == .ready {
                state.text = status("Ready", in: live)
                mic.backgroundColor = mint
                mic.setTitle("  Hold to talk", for: .normal)
                mic.accessibilityLabel = "Start dictation"
                mic.accessibilityHint = "Activate again to finish and insert."
                mic.isHidden = false
            } else {
                mic.isHidden = true
                state.text = live.phase == .error ? "Check the session in Voxa" : status("Waiting", in: live)
            }
            return
        }
        mic.isHidden = true
        if live != nil { state.text = "Allow Full Access for live dictation" }
        guard let item = store?.read() else { return }
        guard item.id != lastAttempt && item.id != Receipt.last else {
            state.text = "Voxa  •  Already used"
            return
        }
        ready = item.id
        destination = textDocumentProxy.documentIdentifier
        let remaining = Int(ceil(item.created.addingTimeInterval(Transfer.lifetime).timeIntervalSinceNow))
        state.text = "Voxa  •  Message ready  ·  \(max(0, remaining))s"
        insert.isHidden = false
    }

    @objc private func insertTransfer() {
        guard pending == nil, visible, let token = ready, supported, view.window != nil,
              let item = store?.read(), item.id == token,
              token != lastAttempt, token != Receipt.last,
              textDocumentProxy.documentIdentifier == destination else {
            refresh()
            return
        }
        // Claim before insertText, which gives no delivery confirmation. Never retry automatically.
        do { try Receipt.claim(token) } catch {
            state.text = "Could not prepare insertion"
            return
        }
        lastAttempt = token
        ready = nil
        textDocumentProxy.insertText(item.text)
        refresh()
    }

    private func send(_ action: LiveAction, for hold: Hold) -> Bool {
        guard hasFullAccess, let liveStore, liveStore.readState()?.id == hold.session,
              ending == nil, !stopPending(for: hold.session) else { return false }
        do {
            try liveStore.writeCommand(LiveCommand(session: hold.session, request: hold.id,
                                               action: action, updated: Date()))
            return true
        } catch { return false }
    }

    @objc private func beginHold() {
        start(accessibleToggle: false)
    }

    private func start(accessibleToggle: Bool) {
        guard visible, view.window != nil, pending == nil, !mic.isHidden, supported, hasFullAccess,
              let live = liveStore?.readState(), live.id == displayedSession, live.phase == .ready else { return }
        let hold = Hold(session: live.id, document: textDocumentProxy.documentIdentifier,
                        accessibleToggle: accessibleToggle)
        pending = hold
        guard send(.hold, for: hold) else {
            cancelHold("Check Full Access in Settings")
            return
        }
        state.text = "Starting…"
        mic.backgroundColor = .systemOrange
        mic.setTitle("  Release", for: .normal)
        mic.accessibilityLabel = "Finish dictation"
        mic.accessibilityHint = "Insert in this field."
        scheduleRefresh()
    }

    @objc private func releaseHold() {
        guard var hold = pending, hold.released == nil else { return }
        guard visible, view.window != nil, supported, hasFullAccess,
              textDocumentProxy.documentIdentifier == hold.document,
              let live = liveStore?.readState(), live.id == hold.session,
              live.request == hold.id, live.phase == .listening else {
            cancelHold("Hold until Listening appears")
            return
        }
        guard send(.finish, for: hold) else {
            cancelHold("Could not finish dictation")
            return
        }
        hold.released = ContinuousClock().now
        pending = hold
        mic.isHidden = true
        state.text = "Finishing…  •  Keep the cursor here"
    }

    @objc private func switchingKeyboard() {
        cancelHold()
    }

    @objc private func abandonHold() {
        if pending?.released == nil { cancelHold() }
    }

    private func cancelHold(_ message: String = "Dictation cancelled") {
        guard let hold = pending else { return }
        complete(hold, .cancel, message)
    }

    private func complete(_ hold: Hold, _ action: LiveAction, _ message: String) {
        pending = nil
        _ = send(action, for: hold)
        mic.isHidden = true
        notice = (message, Date().addingTimeInterval(1.2))
        state.text = message
        scheduleRefresh()
    }

    private func update(_ current: Hold, _ live: LiveState) {
        var hold = current
        let now = ContinuousClock().now
        let elapsed = hold.started.duration(to: now)
        if let released = hold.released, released.duration(to: now) > .seconds(12) {
            cancelHold("Timed out. Try again.")
            return
        }
        let matching = live.request == hold.id
        if matching && live.phase == .error {
            complete(hold, .consumed, live.message ?? "Try dictating again")
            return
        }
        if hold.released != nil {
            guard matching else { cancelHold(); return }
            // Let a tap on End finish before committing a pending result.
            if end.isTracking { return }
            switch live.phase {
            case .listening, .finishing:
                return
            case .result:
                guard let text = live.text, !text.isEmpty, text.utf8.count <= Transfer.byteLimit else {
                    cancelHold("No text to insert")
                    return
                }
                // Drop the in-memory capability before inserting. insertText
                // may invoke textDidChange synchronously and has no receipt.
                pending = nil
                textDocumentProxy.insertText(text)
                complete(hold, .consumed, "Voxa  •  Done")
            default:
                cancelHold()
            }
            return
        }
        // Stop heartbeats if UIKit loses the touch stream before touchUp.
        guard hold.accessibleToggle || mic.isTracking else {
            cancelHold()
            return
        }
        if matching && live.phase == .listening {
            hold.acknowledged = true
            state.text = status("Listening", in: live)
        } else if live.phase != .ready || hold.acknowledged || elapsed > .milliseconds(2500) {
            cancelHold("Check the session in Voxa")
            return
        }
        if elapsed > .seconds(52) {
            cancelHold("Dictation timed out")
            return
        }
        if hold.heartbeat.duration(to: now) >= .milliseconds(330) {
            guard send(.hold, for: hold) else { cancelHold(); return }
            hold.heartbeat = now
        }
        pending = hold
    }

    private func stack() -> UIStackView {
        let stack = UIStackView()
        stack.spacing = 4
        return stack
    }

    private func style(_ button: UIButton, special: Bool) {
        button.backgroundColor = special ? .tertiarySystemFill : .systemBackground
        button.tintColor = .label
        button.layer.cornerRadius = 6
        button.titleLabel?.font = .systemFont(ofSize: special ? 15 : 18)
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.72
        button.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    }

    private func button(_ title: String, special: Bool = false, action: @escaping (KeyboardViewController) -> Void) -> UIButton {
        let button = UIButton(type: .system)
        style(button, special: special)
        button.setTitle(title, for: .normal)
        button.addAction(UIAction { [weak self] _ in
            if let self {
                self.cancelHold()
                action(self)
            }
        }, for: .touchUpInside)
        return button
    }

    private func renderKeys() {
        rows.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let lines: [String]
        if symbols {
            lines = more ? ["[]{}#%^*+=", "_\\|~<>€£¥•", "`.,?!'"] : ["1234567890", "-/:;()$&@\u{22}", ".,?!'"]
        } else {
            lines = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
        }
        for (index, line) in lines.enumerated() {
            let row = stack()
            row.distribution = .fillEqually
            if index == 2 {
                let toggle = button(symbols ? (more ? "123" : "#+") : (shift ? "⇧" : "↑"), special: true) {
                    if $0.symbols { $0.more.toggle() } else { $0.shift.toggle() }
                    $0.renderKeys()
                }
                toggle.accessibilityLabel = symbols ? "More symbols" : "Shift"
                if shift && !symbols { toggle.backgroundColor = mint; toggle.setTitleColor(pine, for: .normal) }
                row.addArrangedSubview(toggle)
            }
            for char in line {
                let key = shift && !symbols ? String(char).uppercased() : String(char)
                row.addArrangedSubview(button(key) { controller in
                    controller.textDocumentProxy.insertText(key)
                    if controller.shift {
                        controller.shift = false
                        controller.renderKeys()
                    }
                })
            }
            if index == 2 {
                let delete = button("⌫", special: true) { $0.textDocumentProxy.deleteBackward() }
                delete.accessibilityLabel = "Delete"
                row.addArrangedSubview(delete)
            }
            rows.addArrangedSubview(row)
        }
        let row = stack()
        let layout = button(symbols ? "ABC" : "123", special: true) {
            $0.symbols.toggle()
            $0.more = false
            $0.shift = false
            $0.renderKeys()
        }
        row.addArrangedSubview(layout)
        row.addArrangedSubview(globe)
        let space = button("space") { $0.textDocumentProxy.insertText(" ") }
        row.addArrangedSubview(space)
        let enter = button("return", special: true) { $0.textDocumentProxy.insertText("\n") }
        row.addArrangedSubview(enter)
        NSLayoutConstraint.activate([
            layout.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: 0.16),
            enter.widthAnchor.constraint(equalTo: row.widthAnchor, multiplier: 0.22)
        ])
        rows.addArrangedSubview(row)
    }
}

private final class HoldButton: UIButton {
    var activate: (() -> Void)?

    override func accessibilityActivate() -> Bool {
        guard let activate else { return false }
        activate()
        return true
    }
}

// The extension can read the App Group without Full Access. Keep only a UUID in
// its own private cache to suppress accidental repeats across keyboard launches.
private enum Receipt {
    static var url: URL {
        URL.cachesDirectory.appendingPathComponent("last-transfer")
    }
    static var last: UUID? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return UUID(uuidString: String(decoding: data, as: UTF8.self))
    }
    static func claim(_ id: UUID) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(id.uuidString.utf8).write(to: url, options: [.atomic, .completeFileProtection])
    }
}
