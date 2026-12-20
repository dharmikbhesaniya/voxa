import Foundation

/// Written only by the containing app after an explicit handoff. Read-only for the keyboard.
struct Transfer: Codable, Equatable {
    static let lifetime: TimeInterval = 90
    // Bound untrusted App Group messages independently of speaking time.
    static let byteLimit = 512 * 1024
    let id: UUID
    let text: String
    let created: Date

    func isCurrent(at date: Date) -> Bool {
        let age = date.timeIntervalSince(created)
        return age >= 0 && age < Self.lifetime && !text.isEmpty && text.utf8.count <= Self.byteLimit
    }
}

struct TransferStore {
    enum Failure: Error { case unavailable, invalidText }

    static var shared: TransferStore? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "VoxaAppGroup") as? String,
              let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { return nil }
        return TransferStore(folder: url.appendingPathComponent("Dictation", isDirectory: true))
    }

    let folder: URL
    private var file: URL { folder.appendingPathComponent("current.json") }

    func read(at date: Date = Date()) -> Transfer? {
        guard let data = try? Data(contentsOf: file),
              let item = try? JSONDecoder().decode(Transfer.self, from: data),
              item.isCurrent(at: date) else { return nil }
        return item
    }

    #if !VOXA_KEYBOARD
    func stage(_ input: String, at date: Date = Date()) throws -> Transfer {
        let item = Transfer(id: UUID(), text: input.trimmingCharacters(in: .whitespacesAndNewlines), created: date)
        guard item.isCurrent(at: date) else { throw Failure.invalidText }
        var directory = folder
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try directory.setResourceValues(flags)
        try JSONEncoder().encode(item).write(to: file, options: [.atomic, .completeFileProtection])
        return item
    }

    func clear() throws {
        do {
            try FileManager.default.removeItem(at: file)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            return
        }
    }
    #endif
}
