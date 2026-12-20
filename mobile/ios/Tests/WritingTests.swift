import Foundation
import XCTest

final class WritingTests: XCTestCase {
    private func format(_ input: String, locale: String = "en-US",
                        options: WritingOptions = WritingOptions()) -> String {
        Writing.format(input, locale: locale, options: options)
    }

    func testFillerCleanupAndCorrections() {
        XCTAssertEqual(format("Um, meet at five, actually six."), "Meet at six.")
        XCTAssertEqual(format("uh, call on Friday, I mean Monday", locale: "en_IN"), "Call on Monday.")
        XCTAssertEqual(format("meet at 12, make that 2"), "Meet at 2.")
        XCTAssertEqual(format("erm, umm!"), "")
        XCTAssertEqual(format("  "), "")
        XCTAssertEqual(format("the drummer actually meant summer"), "The drummer actually meant summer.")
        XCTAssertEqual(format("it cost $12, actually 13"), "It cost $12, actually 13.")
        XCTAssertEqual(format("at 1:20 actually 3:00"), "At 1:20 actually 3:00.")
    }

    func testSpokenFormattingAndSafeCapitalization() {
        XCTAssertEqual(format("hello comma Sam new line how are you question mark new paragraph thanks"),
                       "Hello, Sam.\nHow are you?\n\nThanks.")
        XCTAssertEqual(format("first part full stop line break great exclamation mark"), "First part.\nGreat!")
        XCTAssertEqual(format("a new line of work"), "A new line of work.")
        XCTAssertEqual(format("iPhone is ready"), "iPhone is ready.")
        XCTAssertEqual(format("me@example.com"), "me@example.com")
        XCTAssertEqual(format("https://example.com/Case"), "https://example.com/Case")
    }

    func testNumberedListsNeedClearSequence() {
        XCTAssertEqual(format("one apples two pears three oranges"), "1. Apples\n2. Pears\n3. Oranges")
        XCTAssertEqual(format("Plan: first arrive second call"), "Plan:\n1. Arrive\n2. Call")
        XCTAssertEqual(format("1. apples 2. pears 3. oranges"), "1. Apples\n2. Pears\n3. Oranges")
        XCTAssertEqual(format("one apple two pears"), "One apple two pears.")
        XCTAssertEqual(format("one apple three pears four oranges"), "One apple three pears four oranges.")
        XCTAssertEqual(format("one hundred two hundred three hundred"), "One hundred two hundred three hundred.")
    }

    func testIndependentWritingTogglesSurviveRoundTrip() throws {
        var options = WritingOptions()
        options.cleanup = false
        options.commands = false
        options.punctuation = false
        options.corrections = false
        options.lists = false
        options.phrases = ["vox ah": "Voxa"]
        let data = try JSONEncoder().encode(options)
        XCTAssertEqual(try JSONDecoder().decode(WritingOptions.self, from: data), options)
        let raw = "um, at five actually six new line one me two you three us"
        XCTAssertEqual(format(raw, options: options), raw)
        XCTAssertEqual(format("vox ah new line done", options: options), "Voxa new line done")
        options.commands = true
        XCTAssertEqual(format("vox ah new line done", options: options), "Voxa\ndone")
        options.lists = true
        XCTAssertEqual(format("one me two you three us", options: options), "1. me\n2. you\n3. us")
    }

    func testNonEnglishSkipsEnglishRulesButAllowsPhrases() {
        var options = WritingOptions()
        options.phrases = ["નામ": "Voxa"]
        for (locale, text) in [("hi-IN", "नमस्ते"), ("gu-IN", "આભાર 👋🏽"), ("ja-JP", "こんにちは"),
                               ("fr-FR", "um one actually two new line hello")] {
            XCTAssertEqual(format(text, locale: locale, options: options), text)
        }
        XCTAssertEqual(format("નામ લખો", locale: "gu-IN", options: options), "Voxa લખો")
    }

    func testPhrasesAreWholeLongestLiteralAndNonrecursive() {
        var options = WritingOptions()
        options.phrases = [
            "vox ah": "Voxa", "vox ah app": "Voxa Local", "hello": "$1 \\ ✨\nnew line",
            "new line": "literal", "C++": "cplusplus", "foo": "wrong"
        ]
        XCTAssertEqual(format("open VOX AH app for vox ah", options: options), "Open Voxa Local for Voxa")
        XCTAssertEqual(format("hello", options: options), "$1 \\ ✨\nnew line")
        XCTAssertEqual(format("new line", options: options), "literal")
        XCTAssertEqual(format("C++", options: options), "cplusplus")
        XCTAssertEqual(format("food üfoo foo2 my_foo", locale: "de", options: options), "food üfoo foo2 my_foo")
        XCTAssertEqual(format("\u{E000} vox ah \u{E001}", options: options), "\u{E000} Voxa \u{E001}")
    }

    func testLimitsNeverReturnPartialPhrases() {
        var options = WritingOptions()
        options.phrases = ["a": String(repeating: "😀", count: 250)]
        let long = Array(repeating: "a", count: 17).joined(separator: " ")
        XCTAssertEqual(format(long, options: options), long)
        options.phrases = ["a": String(repeating: "😀", count: 251), "b": " ", "c": "okay"]
        XCTAssertEqual(format("a b c", locale: "fr", options: options), "a b okay")
        let atLimit = String(repeating: "a", count: Transfer.byteLimit)
        XCTAssertEqual(format(atLimit), atLimit)
        XCTAssertEqual(format(atLimit + " more"), atLimit + " more")
    }
}
