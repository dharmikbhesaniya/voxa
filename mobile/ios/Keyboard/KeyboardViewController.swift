import UIKit

/// A typing keyboard with a user-triggered handoff. No audio, pasteboard or network APIs.
final class KeyboardViewController: UIInputViewController {
    private let rows = UIStackView()
    private let insert = UIButton(type: .system)
    private let state = UILabel()
    private let globe = UIButton(type: .system)
    private let store = TransferStore.shared
    private var shift = false
    private var symbols = false
    private var more = false
    private var ready: UUID?
    private var destination: UUID?
    private var lastAttempt: UUID?
    private var expiry: Timer?
    private let pine = UIColor(red: 0.055, green: 0.22, blue: 0.20, alpha: 1)
    private let mint = UIColor(red: 0.57, green: 0.95, blue: 0.79, alpha: 1)

    override func viewDidLoad() {
        super.viewDidLoad()
        let banner = stack()
        banner.backgroundColor = pine
        banner.layer.cornerRadius = 10
        banner.isLayoutMarginsRelativeArrangement = true
        banner.directionalLayoutMargins = .init(top: 3, leading: 12, bottom: 3, trailing: 4)
        state.font = .systemFont(ofSize: 13, weight: .medium)
        state.textColor = .white
        state.adjustsFontSizeToFitWidth = true
        state.minimumScaleFactor = 0.78
        banner.addArrangedSubview(state)
        insert.setTitle("Insert", for: .normal)
        insert.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        insert.setTitleColor(pine, for: .normal)
        insert.backgroundColor = mint
        insert.layer.cornerRadius = 7
        insert.widthAnchor.constraint(equalToConstant: 83).isActive = true
        insert.addTarget(self, action: #selector(insertTransfer), for: .touchUpInside)
        banner.addArrangedSubview(insert)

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
            banner.heightAnchor.constraint(equalToConstant: 40)
        ])

        style(globe, special: true)
        globe.setImage(UIImage(systemName: "globe"), for: .normal)
        let width = globe.widthAnchor.constraint(equalToConstant: 44)
        width.priority = .defaultHigh
        width.isActive = true
        globe.accessibilityLabel = "Next keyboard"
        globe.addTarget(self, action: #selector(handleInputModeList(from:with:)), for: .allTouchEvents)
        renderKeys()
    }

    override func viewWillLayoutSubviews() {
        super.viewWillLayoutSubviews()
        globe.isHidden = !needsInputModeSwitchKey
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        refresh()
        expiry?.invalidate()
        expiry = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.refresh() }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        expiry?.invalidate()
        expiry = nil
        ready = nil
        destination = nil
        insert.isHidden = true
        super.viewWillDisappear(animated)
    }

    override func textDidChange(_ textInput: UITextInput?) {
        super.textDidChange(textInput)
        if isViewLoaded { refresh() }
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

    private func refresh() {
        ready = nil
        destination = nil
        insert.isHidden = true
        state.text = "Voxa  •  Record in the app"
        guard supported else {
            state.text = "Voxa  •  Insertion unavailable"
            return
        }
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
        guard let token = ready, supported, view.window != nil,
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
            if let self { action(self) }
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
