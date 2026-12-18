package io.voxa.mobile

/** Offline post-processing. Replacements are literal, single-pass, longest phrase first. */
object Formatter {
    private val filler = Regex("""(?i)(?<![\p{L}\p{N}])(?:uh+|um+|erm+|hmm+)(?![\p{L}\p{N}])[, ]*""")
    private val line = Regex("""(?i)\s*\bnew (paragraph|line)\b[,.]?\s*""")
    private val correction = Regex("""(?i)\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:,?\s+)(?:sorry|actually|make that),?\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b""")
    private val word = """[\p{L}\p{M}\p{N}_]"""

    fun apply(raw: String, language: String, smart: Boolean, dictionary: String, snippets: String): String {
        var text = raw.trim()
        if (smart && language == "en") {
            text = filler.replace(text, "").trimStart(' ', ',')
            text = correction.replace(text) { it.groupValues[2] }
            text = line.replace(text) { if (it.groupValues[1].equals("line", true)) "\n" else "\n\n" }
            text = text.replace(Regex(" {2,}"), " ").trimStart()
            if (text.firstOrNull()?.isLetter() == true && !text.contains("://") && '@' !in text)
                text = text.replaceFirstChar { it.titlecase() }
        }
        val pairs = linkedMapOf<String, String>()
        for (source in listOf(dictionary, snippets)) {
            for (row in source.take(8000).lineSequence()) {
                if ('=' !in row) continue
                val trigger = row.substringBefore('=').trim().lowercase()
                val value = row.substringAfter('=').trim()
                if (trigger.length in 1..100 && value.length in 1..500) pairs[trigger] = value
            }
        }
        if (pairs.isEmpty()) return text
        val choices = pairs.keys.sortedByDescending { it.length }.joinToString("|") { Regex.escape(it) }
        val pattern = Regex("(?<!$word)(?:$choices)(?!$word)", RegexOption.IGNORE_CASE)
        return pattern.replace(text) { pairs[it.value.lowercase()] ?: it.value }
    }
}
