package io.voxa.mobile

import android.content.Context
import android.provider.Settings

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
    val languageNames get() = languages.keys.toList()
    fun setLanguage(context: Context, name: String) {
        require(name in languages)
        preferences(context).edit().putString("language", name).apply()
    }
    internal fun shortcut(context: Context) =
        MicShortcut.fromStored(preferences(context).getString("micShortcut", null))
    internal fun setShortcut(context: Context, shortcut: MicShortcut) {
        preferences(context).edit().putString("micShortcut", shortcut.name).apply()
    }
    internal fun volumeKey(context: Context): VolumeKey {
        val key = preferences(context).getString("volumeKey", null)
        return VolumeKey.entries.firstOrNull { it.name == key } ?: VolumeKey.OFF
    }
    internal fun setVolumeKey(context: Context, value: VolumeKey) {
        preferences(context).edit().remove("armedKey").putString("volumeKey", value.name).apply()
    }

    private fun boot(context: Context): Int = try {
        Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
    } catch (_: SecurityException) {
        -1
    }

    internal fun resumeAfterRestart(context: Context) =
        preferences(context).getBoolean("resumeAfterRestart", true)

    internal fun setResumeAfterRestart(context: Context, enabled: Boolean) {
        preferences(context).edit().putBoolean("resumeAfterRestart", enabled).apply()
        rememberShortcut(context, enabled && ShortcutService.running)
    }

    internal fun rememberShortcut(context: Context, running: Boolean) {
        val edit = preferences(context).edit()
        if (running && resumeAfterRestart(context)) {
            edit.putString("armedKey", volumeKey(context).name).putInt("lastBoot", boot(context))
        } else {
            edit.remove("armedKey").remove("lastBoot")
        }
        edit.apply()
    }

    internal fun restartDue(context: Context): Boolean {
        val saved = preferences(context)
        return ShortcutRestart(resumeAfterRestart(context), saved.getString("armedKey", null),
            saved.getInt("lastBoot", -1)).due(volumeKey(context), boot(context))
    }
}
