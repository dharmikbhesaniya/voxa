import Foundation

struct WritingOptions: Codable, Equatable {
    static let maxPhrases = 128
    static let maxTriggerLength = 100
    static let maxPhraseLength = 500

    var cleanup = true
    var commands = true
    var punctuation = true
    var corrections = true
    var lists = true
    var phrases: [String: String] = [:]
}

/// Pure text transforms. Commands only produce text, never input events.
enum Writing {
    static func format(_ text: String, locale: String, options: WritingOptions) -> String {
        let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty, input.utf8.count <= Transfer.byteLimit else { return input }
        let english = locale.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first == "en"
        let masked = protect(input, phrases: options.phrases)
        var result = masked.text
        if english {
            if options.cleanup {
                let clean = result.replacingPattern(#"(?<!\S)(?:uh+|um+|uhm+|erm+)(?:[ ,\t]+|(?=[.!?]?$))"#, "")
                result = clean
                    .replacingPattern(#"[ \t]+([.,!?])"#, "$1")
                    .replacingPattern(#"[ \t]{2,}"#, " ")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if clean != masked.text && result.allSatisfy({ $0.isPunctuation || $0.isWhitespace }) {
                    return ""
                }
            }
            if options.corrections {
                // Require a replacement of the same kind, preserving unrelated uses of "actually".
                for detail in [
                    #"[0-9]{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve"#,
                    #"(?:mon|tues|wednes|thurs|fri|satur|sun)day|today|tomorrow|yesterday"#
                ] {
                    let pattern = #"(?<![\w.:$€])(?:\#(detail))[, ]+(?:sorry|actually|make that|i mean)[, ]+(\#(detail))(?!\w|[.:]\d)"#
                    result = result.replacingPattern(pattern, "$1")
                }
            }
            if options.commands {
                result = result
                    .replacingPattern(#"[ \t]*\bnew paragraph\b[,.]?[ \t]*"#, "\n\n")
                    .replacingPattern(#"[ \t]*\b(?:new line(?! of\b)|line break)\b[,.]?[ \t]*"#, "\n")
                for (command, symbol) in [("comma", ","), ("question mark", "?"), ("exclamation mark", "!"), ("full stop", ".")] {
                    result = result.replacingPattern(#"[ \t]+\#(command)\b[,.]?"#, symbol)
                }
            }
            if options.lists || options.punctuation {
                result = result.components(separatedBy: "\n").map { line in
                    if options.lists, let numbered = list(line, capitalize: options.punctuation) {
                        return numbered
                    }
                    guard options.punctuation, let last = line.last,
                          !line.contains("@"), !line.contains("://") else { return line }
                    return capitalizedStart(line) + (last.isLetter || last.isNumber ? "." : "")
                }.joined(separator: "\n")
            }
        }
        guard !masked.replacements.isEmpty else {
            return result.utf8.count <= Transfer.byteLimit ? result : input
        }
        // Long dictations can use the full handoff size, while a few repeated
        // words must not expand to hundreds of KiB of saved snippets.
        let expansionLimit = min(Transfer.byteLimit, max(16_384, input.utf8.count * 8))
        var expanded = ""
        for scalar in result.unicodeScalars {
            if let replacement = masked.replacements[scalar] {
                expanded += replacement
            } else {
                expanded.unicodeScalars.append(scalar)
            }
            // Never truncate a snippet or hand off a partial expansion.
            if expanded.utf8.count > expansionLimit { return input }
        }
        return expanded
    }

    private static func capitalizedStart(_ text: String) -> String {
        guard let first = text.first, first.isLowercase,
              let word = text.split(separator: " ", maxSplits: 1).first,
              !word.contains(where: { $0.isUppercase }) else { return text }
        return first.uppercased() + text.dropFirst()
    }

    /// Require a three-part sequence or an explicit heading for a two-item list.
    private static func list(_ line: String, capitalize: Bool) -> String? {
        guard line.contains(" ") else { return nil }
        let source = line as NSString
        for sequence in [
            ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"],
            ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"],
            (1...10).map { String($0) }
        ] {
            let pattern = #"(?:^|[ ,;:])(\#(sequence.joined(separator: "|")))[.,:)]? +"#
            guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { continue }
            let hits = regex.matches(in: line, range: NSRange(location: 0, length: source.length))
            guard hits.count >= 2, hits.count <= sequence.count,
                  hits.enumerated().allSatisfy({ index, hit in
                      source.substring(with: hit.range(at: 1)).lowercased() == sequence[index]
                  }) else { continue }
            let heading = source.substring(to: hits[0].range(at: 1).location).trimmingCharacters(in: .whitespaces)
            guard heading.isEmpty ? hits.count >= 3 : heading.hasSuffix(":") else { continue }
            var rows: [String] = heading.isEmpty ? [] : [heading]
            for (index, hit) in hits.enumerated() {
                let start = NSMaxRange(hit.range)
                let end = index + 1 == hits.count ? source.length : hits[index + 1].range.location
                let item = source.substring(with: NSRange(location: start, length: end - start))
                    .trimmingCharacters(in: CharacterSet(charactersIn: " ,;"))
                guard !item.isEmpty, item.range(of: #"(?i)^(?:hundred|thousand|million|billion)\b|[.?!]\s"#,
                                                options: .regularExpression) == nil else { return nil }
                rows.append("\(index + 1). " + (capitalize ? capitalizedStart(item) : item))
            }
            return rows.joined(separator: "\n")
        }
        return nil
    }

    /// Replace whole spoken triggers with unused private scalars before smart edits.
    /// Reveal each scalar once so newlines, $1 and even other triggers stay literal.
    private static func protect(_ input: String, phrases: [String: String])
        -> (text: String, replacements: [Unicode.Scalar: String]) {
        guard !phrases.isEmpty, phrases.count <= WritingOptions.maxPhrases else { return (input, [:]) }
        var terms: [String: String] = [:]
        for key in phrases.keys.sorted() {
            let trigger = key.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !trigger.isEmpty, trigger.utf16.count <= WritingOptions.maxTriggerLength,
                  let value = phrases[key],
                  !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  value.utf16.count <= WritingOptions.maxPhraseLength else { continue }
            terms[trigger] = value
        }
        guard !terms.isEmpty else { return (input, [:]) }
        let alternatives = terms.keys.sorted { $0.utf16.count > $1.utf16.count }
            .map { NSRegularExpression.escapedPattern(for: $0) }.joined(separator: "|")
        let pattern = #"(?<![\p{L}\p{N}\p{M}_])(?:\#(alternatives))(?![\p{L}\p{N}\p{M}_])"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return (input, [:]) }
        let source = input as NSString
        let used = Set(input.unicodeScalars)
        var codes = (0xE000...0xF8FF).lazy.compactMap { Unicode.Scalar($0) }.filter { !used.contains($0) }.makeIterator()
        var replacements: [Unicode.Scalar: String] = [:]
        var tokens: [String: Unicode.Scalar] = [:]
        var result = ""
        var cursor = 0
        for match in regex.matches(in: input, range: NSRange(location: 0, length: source.length)) {
            let key = source.substring(with: match.range).lowercased()
            guard let value = terms[key], let code = tokens[key] ?? codes.next() else { continue }
            tokens[key] = code
            replacements[code] = value
            result += source.substring(with: NSRange(location: cursor, length: match.range.location - cursor))
            result.unicodeScalars.append(code)
            cursor = NSMaxRange(match.range)
        }
        result += source.substring(from: cursor)
        return (result, replacements)
    }
}

private extension String {
    func replacingPattern(_ pattern: String, _ template: String) -> String {
        replacingOccurrences(of: pattern, with: template, options: [.regularExpression, .caseInsensitive])
    }
}
