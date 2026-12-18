package io.voxa.mobile

import android.content.Context

object Prefs {
    private val languages = linkedMapOf(
        "English" to "en", "Hindi" to "hi", "Gujarati" to "gu", "Auto" to "auto",
        "Spanish" to "es", "French" to "fr", "German" to "de", "Italian" to "it",
        "Portuguese" to "pt", "Japanese" to "ja", "Chinese" to "zh"
    )
    fun preferences(context: Context) = context.getSharedPreferences("voxa", Context.MODE_PRIVATE)
    fun language(context: Context): String =
        preferences(context).getString("language", null)?.takeIf { it in languages } ?: "English"
    fun code(context: Context) = languages.getValue(language(context))
    fun cycleLanguage(context: Context): String {
        val names = languages.keys.toList()
        val next = names[(names.indexOf(language(context)) + 1) % names.size]
        preferences(context).edit().putString("language", next).apply()
        return next
    }
}
