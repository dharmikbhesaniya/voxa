import Foundation

enum LivePhase: String, Codable {
    case ready, listening, finishing, result, error
}

enum LiveAction: String, Codable {
    case hold, finish, cancel, consumed
}

enum LiveDecision: Equatable {
    case wait, start(UUID), finish, cancel, reset, stop
}

struct LiveCommand: Codable, Equatable {
    static let lifetime: TimeInterval = 1.5
    let session: UUID
    let request: UUID
    let action: LiveAction
    let updated: Date

    func isCurrent(at date: Date) -> Bool {
        let age = date.timeIntervalSince(updated)
        return age >= 0 && age < Self.lifetime
    }
}

struct LiveState: Codable, Equatable {
    static let lifetime: TimeInterval = 120
    static let heartbeatLimit: TimeInterval = 3

    let id: UUID
    let expires: Date
    let updated: Date
    let phase: LivePhase
    let request: UUID?
    let text: String?
    let message: String?

    func isCurrent(at date: Date) -> Bool {
        let age = date.timeIntervalSince(updated)
        guard age >= 0, age < Self.heartbeatLimit, date < expires,
              expires.timeIntervalSince(updated) <= Self.lifetime,
              (message?.utf8.count ?? 0) <= 512 else { return false }
        switch phase {
        case .ready:
            return request == nil && text == nil
        case .listening, .finishing:
            return request != nil && text == nil
        case .result:
            guard request != nil, let text, text.utf8.count <= Transfer.byteLimit else { return false }
            return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        case .error:
            return text == nil
        }
    }

    /// The keyboard renews a hold while the user's finger is down. Once
    /// released, speech recognition may take longer than one command lifetime.
    func decision(for command: LiveCommand?, at date: Date = Date()) -> LiveDecision {
        guard isCurrent(at: date) else { return .stop }
        let current = command.flatMap { item in
            item.session == id && item.isCurrent(at: date) ? item : nil
        }
        let action = current?.request == request ? current?.action : nil
        switch phase {
        case .ready:
            guard let current, current.action == .hold else { return .wait }
            return .start(current.request)
        case .listening:
            if action == .hold { return .wait }
            if action == .finish { return .finish }
            return .cancel
        case .finishing:
            return action == .cancel ? .cancel : .wait
        case .result, .error:
            return action == .consumed || action == .cancel ? .reset : .wait
        }
    }
}

/// Each process owns one file. Atomic replacement gives readers a complete
/// snapshot even if the app or its keyboard is suspended mid-write.
struct LiveStore {
    enum Failure: Error { case invalidPayload }

    let folder: URL
    private var stateURL: URL { folder.appendingPathComponent("live-state.json") }
    private var commandURL: URL { folder.appendingPathComponent("live-command.json") }
    // A single byte may expand to a six-byte escape in JSON.
    private static let stateBytes = Transfer.byteLimit * 6 + 4096
    private static let commandBytes = 512

    func readState(at date: Date = Date()) -> LiveState? {
        guard let state: LiveState = read(stateURL, limit: Self.stateBytes),
              state.isCurrent(at: date) else { return nil }
        return state
    }

    func readCommand(at date: Date = Date()) -> LiveCommand? {
        guard let command: LiveCommand = read(commandURL, limit: Self.commandBytes),
              command.isCurrent(at: date) else { return nil }
        return command
    }

    private func read<Item: Decodable>(_ url: URL, limit: Int) -> Item? {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        guard let bytes = try? handle.read(upToCount: limit + 1), bytes.count <= limit else { return nil }
        return try? JSONDecoder().decode(Item.self, from: bytes)
    }

    func writeCommand(_ command: LiveCommand) throws {
        guard command.isCurrent(at: command.updated) else { throw Failure.invalidPayload }
        try write(command, to: commandURL, limit: Self.commandBytes)
    }

    #if !VOXA_KEYBOARD
    func writeState(_ state: LiveState) throws {
        guard state.isCurrent(at: state.updated) else { throw Failure.invalidPayload }
        try write(state, to: stateURL, limit: Self.stateBytes)
    }

    func clear() throws {
        var failure: Error?
        for url in [stateURL, commandURL] {
            do { try FileManager.default.removeItem(at: url) }
            catch let error as CocoaError where error.code == .fileNoSuchFile { continue }
            catch { failure = error }
        }
        if let failure { throw failure }
    }
    #endif

    private func write<Item: Encodable>(_ item: Item, to file: URL, limit: Int) throws {
        let data = try JSONEncoder().encode(item)
        guard data.count <= limit else { throw Failure.invalidPayload }
        if !FileManager.default.fileExists(atPath: file.path) {
            var directory = folder
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            var flags = URLResourceValues()
            flags.isExcludedFromBackup = true
            try directory.setResourceValues(flags)
        }
        try data.write(to: file, options: [.atomic, .completeFileProtection])
    }
}
