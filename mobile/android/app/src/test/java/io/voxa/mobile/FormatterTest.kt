package io.voxa.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class FormatterTest {
    @Test fun correctionsAndFillers() {
        assertEquals("Meet at six.", Formatter.apply("um, meet at five, actually six.", "en", true, "", ""))
        assertEquals("Do not call him.", Formatter.apply("do not call him.", "en", true, "", ""))
    }
    @Test fun paragraphs() {
        assertEquals("Start\n\nEnd", Formatter.apply("Start new paragraph End", "en", true, "", ""))
    }
    @Test fun scriptPreserved() {
        for (phrase in listOf("नमस्ते", "આભાર", "今天的天气很好"))
            assertEquals(phrase, Formatter.apply(phrase, "auto", true, "", ""))
    }
    @Test fun exactPhraseAndLiterals() {
        assertEquals("Use C++ for Voxa App", Formatter.apply("Use c plus plus for vox ah app", "en", true,
            "c plus plus = C++\nvox ah = Voxa\nvox ah app = Voxa App", ""))
        assertEquals("hello @ me", Formatter.apply("hello @ me", "en", false, "hell = nope", ""))
    }
    @Test fun shortcutsAreNotRecursive() {
        assertEquals("new line", Formatter.apply("closing", "en", true,
            "closing = wrong\nnew line = wrong", "closing = new line"))
    }
}
