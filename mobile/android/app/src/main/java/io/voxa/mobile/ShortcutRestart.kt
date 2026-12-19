package io.voxa.mobile

/** A saved button alone is not proof that the user started the shortcut. */
internal data class ShortcutRestart(val enabled: Boolean, val armedKey: String?, val lastBoot: Int) {
    fun due(key: VolumeKey, boot: Int): Boolean =
        enabled && key != VolumeKey.OFF && armedKey == key.name && lastBoot >= 0 && boot > lastBoot
}
