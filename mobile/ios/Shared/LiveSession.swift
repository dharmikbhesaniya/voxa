import Foundation

enum LivePhase: String, Codable {
    case ready, listening, finishing, result, error
}

enum LiveAction: String, Codable {
    case hold, finish, cancel, consumed, endSession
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
        // A stop can only close its own session. It must survive a delayed
        // host wake, unlike commands that could record or insert text.
        return action == .endSession || (age >= 0 && age < Self.lifetime)
    }
}

/// Only this preference persists. It never authorizes a new microphone session.
enum KeyboardTimeout: String, Codable, CaseIterable {
    case untilStopped, oneHour, fifteenMinutes, fiveMinutes, twoMinutes

    var label: String {
        switch self {
        case .untilStopped: return "Until stopped"
        case .oneHour: return "1 hour"
        case .fifteenMinutes: return "15 minutes"
        case .fiveMinutes: return "5 minutes"
        case .twoMinutes: return "2 minutes"
        }
    }

    var seconds: TimeInterval? {
        switch self {
        case .untilStopped: return nil
        case .oneHour: return 3600
        case .fifteenMinutes: return 900
        case .fiveMinutes: return 300
        case .twoMinutes: return 120
        }
    }
}

/// The host owns both clocks. A state heartbeat never renews the idle timeout.
/// A real hold pauses the timer, so expiry never cuts off a sentence.
struct SessionTimer {
    let timeout: KeyboardTimeout
    private(set) var expires: Date?
    private var deadline: ContinuousClock.Instant?

    init(_ timeout: KeyboardTimeout, at date: Date = Date(),
         instant: ContinuousClock.Instant = ContinuousClock().now) {
        self.timeout = timeout
        transition(to: .ready, at: date, instant: instant)
    }

    mutating func transition(to phase: LivePhase, at date: Date = Date(),
                             instant: ContinuousClock.Instant = ContinuousClock().now) {
        let seconds = phase == .ready ? timeout.seconds : nil
        expires = seconds.map { date.addingTimeInterval($0) }
        deadline = seconds.map { instant.advanced(by: .seconds($0)) }
    }

    func hasExpired(at date: Date = Date(), instant: ContinuousClock.Instant = ContinuousClock().now) -> Bool {
        if let expires, date >= expires { return true }
        if let deadline, instant >= deadline { return true }
        return false
    }
}

struct LiveState: Codable, Equatable {
    static let heartbeatLimit: TimeInterval = 3
    static let standbyLimit: TimeInterval = 12

    let id: UUID
    let timeout: KeyboardTimeout
    let expires: Date?
    let updated: Date
    let phase: LivePhase
    let request: UUID?
    let text: String?
    let message: String?

    // Standby status contains no transcript. Keep the short stale-data cutoff
    // for every sensitive phase while reducing idle writes to the App Group.
    var refreshInterval: TimeInterval { phase == .ready ? 5 : 0.75 }

    // The extension must reject stale state. A host whose existing audio
    // engine is still active can publish a fresh ID after a scheduling gap.
    func needsFreshConnection(at date: Date = Date()) -> Bool {
        timeout == .untilStopped && phase == .ready &&
            date.timeIntervalSince(updated) >= Self.standbyLimit
    }

    func isCurrent(at date: Date) -> Bool {
        let age = date.timeIntervalSince(updated)
        let limit = phase == .ready ? Self.standbyLimit : Self.heartbeatLimit
        guard age >= 0, age < limit, (message?.utf8.count ?? 0) <= 512 else { return false }
        if phase == .ready, let seconds = timeout.seconds {
            guard let expires, date < expires, expires.timeIntervalSince(updated) <= seconds else { return false }
        } else if expires != nil {
            return false
        }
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
        // Ending a session is independent of any active utterance.
        if current?.action == .endSession { return .stop }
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
    private var endURL: URL { folder.appendingPathComponent("live-end.json") }
    private var commandURL: URL { folder.appendingPathComponent("live-command.json") }
    // A single byte may expand to a six-byte escape in JSON.
    private static let stateBytes = Transfer.byteLimit * 6 + 4096
    private static let commandBytes = 512

    func readState(at date: Date = Date()) -> LiveState? {
        guard let state: LiveState = read(stateURL, limit: Self.stateBytes),
              state.isCurrent(at: date) else { return nil }
        return state
    }

    func endRequest(for session: UUID) -> LiveCommand? {
        guard let end: LiveCommand = read(endURL, limit: Self.commandBytes),
              end.action == .endSession, end.session == session else { return nil }
        return end
    }

    func readCommand(for session: UUID, at date: Date = Date()) -> LiveCommand? {
        if let end = endRequest(for: session) { return end }
        guard let command: LiveCommand = read(commandURL, limit: Self.commandBytes),
              command.session == session, command.isCurrent(at: date) else { return nil }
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
        // A delayed keyboard heartbeat must not overwrite an explicit stop.
        try write(command, to: command.action == .endSession ? endURL : commandURL, limit: Self.commandBytes)
    }

    #if !VOXA_KEYBOARD
    func writeState(_ state: LiveState) throws {
        guard state.isCurrent(at: state.updated) else { throw Failure.invalidPayload }
        try write(state, to: stateURL, limit: Self.stateBytes)
    }

    func clear(preserveEnd: Bool = false) throws {
        var failure: Error?
        for url in (preserveEnd ? [stateURL, commandURL] : [stateURL, commandURL, endURL]) {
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
        // Only the stop marker (two random IDs, action and timestamp) can
        // be read while locked. It cannot request audio or carry any text.
        let protection: Data.WritingOptions = file == endURL
            ? .completeFileProtectionUntilFirstUserAuthentication : .completeFileProtection
        try data.write(to: file, options: [.atomic, protection])
    }
}
