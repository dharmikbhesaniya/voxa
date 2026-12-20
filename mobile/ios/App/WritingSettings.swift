import SwiftUI
import AppIntents

/// Saved only in the containing app, separate from the keyboard's App Group.
enum WritingPreferences {
    private static var file: URL {
        URL.applicationSupportDirectory.appendingPathComponent("Writing", isDirectory: true)
            .appendingPathComponent("options.json")
    }
    static func load() -> WritingOptions {
        guard let data = try? Data(contentsOf: file),
              let value = try? JSONDecoder().decode(WritingOptions.self, from: data) else {
            return WritingOptions()
        }
        return value
    }

    static func save(_ value: WritingOptions) throws {
        var folder = file.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try folder.setResourceValues(flags)
        try JSONEncoder().encode(value).write(to: file, options: [.atomic, .completeFileProtection])
    }
}

/// Shortcuts can pass in text the user explicitly provides. This action never
/// opens an audio session, inspects a field, or writes to the clipboard.
struct FormatWithVoxa: AppIntent {
    static var title: LocalizedStringResource = "Format text with Voxa"
    static var description = IntentDescription("Apply your Voxa writing preferences to the provided text.")
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication
    @Parameter(title: "Text") var input: String

    func perform() async throws -> some IntentResult & ReturnsValue<String> {
        let locale = UserDefaults.standard.string(forKey: "speechLocale") ?? "en-US"
        return .result(value: Writing.format(input, locale: locale, options: WritingPreferences.load()))
    }
}

struct WritingSettings: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var value: WritingOptions
    @State private var trigger = ""
    @State private var replacement = ""
    private var phrase: String { trigger.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var output: String { replacement.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var existing: String? {
        value.phrases.keys.first { $0.caseInsensitiveCompare(phrase) == .orderedSame }
    }
    private var valid: Bool {
        !phrase.isEmpty && !output.isEmpty && phrase.utf16.count <= WritingOptions.maxTriggerLength &&
        output.utf16.count <= WritingOptions.maxPhraseLength &&
        (existing != nil || value.phrases.count < WritingOptions.maxPhrases)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle("Remove fillers", isOn: $value.cleanup)
                    Toggle("Spoken corrections", isOn: $value.corrections)
                    Toggle("Spoken punctuation and line breaks", isOn: $value.commands)
                    Toggle("Numbered lists", isOn: $value.lists)
                    Toggle("Automatic punctuation", isOn: $value.punctuation)
                } header: {
                    Text("Writing")
                } footer: {
                    Text("English cleanup recognizes phrases like “at five, actually six” and “new paragraph”. Apple’s punctuation depends on the language.")
                }

                Section {
                    TextField("When I say", text: $trigger)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                    TextField("Type this instead", text: $replacement, axis: .vertical)
                        .lineLimit(1...5)
                    Button(existing == nil ? "Add phrase" : "Update phrase") {
                        if let existing { value.phrases.removeValue(forKey: existing) }
                        value.phrases[phrase] = output
                        trigger = ""
                        replacement = ""
                    }.disabled(!valid)
                } header: {
                    Text("Personal dictionary and snippets")
                } footer: {
                    Text("Save up to 128 phrases on this device. Say “my sign off” to insert a saved signature. Each trigger allows 100 characters and each replacement allows 500.")
                }
                if !value.phrases.isEmpty {
                    Section("Saved phrases") {
                        ForEach(value.phrases.keys.sorted(), id: \.self) { key in
                            Button {
                                trigger = key
                                replacement = value.phrases[key] ?? ""
                            } label: {
                                VStack(alignment: .leading) {
                                    Text(key).fontWeight(.semibold)
                                    Text(value.phrases[key] ?? "").foregroundStyle(.secondary).lineLimit(3)
                                }
                            }
                            .swipeActions {
                                Button("Delete", role: .destructive) { value.phrases.removeValue(forKey: key) }
                            }
                        }
                    }
                }
                Section("Shortcuts") {
                    Text("Use Format text with Voxa in Apple Shortcuts to apply these settings to text you provide. On iPhones with an Action button, assign Open App → Voxa for quick access.")
                }
            }
            .navigationTitle("Writing preferences")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
