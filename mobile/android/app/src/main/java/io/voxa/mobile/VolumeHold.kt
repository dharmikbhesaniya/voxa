package io.voxa.mobile

import android.text.InputType

internal enum class VolumeKey(val title: String) {
    OFF("Off"), UP("Volume up"), DOWN("Volume down")
}

/** Metadata only. Even a restart of the same editor gets a fresh generation. */
internal data class EditorTarget(
    val generation: Long,
    val packageName: String?,
    val field: Int,
    val start: Int,
    val end: Int,
    val inputType: Int,
) {
    fun acceptsDictation(): Boolean {
        if (packageName.isNullOrBlank() || start < 0 || end < 0) return false
        if ((inputType and InputType.TYPE_MASK_CLASS) != InputType.TYPE_CLASS_TEXT) return false
        return when (inputType and InputType.TYPE_MASK_VARIATION) {
            InputType.TYPE_TEXT_VARIATION_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD -> false
            else -> true
        }
    }
}

/** A press can produce a volume step or one insertion, never both. */
internal class VolumeHold(private val target: EditorTarget, private val downAt: Long) {
    companion object { const val DELAY_MS = 450L }

    enum class Release { VOLUME, TRANSCRIBE, DISCARD, IGNORE }
    private enum class Phase { WAITING, RECORDING, RELEASED, DONE }
    private var phase = Phase.WAITING

    fun begin(now: Long, current: EditorTarget?): Boolean {
        if (phase != Phase.WAITING || now - downAt < DELAY_MS) return false
        if (current != target || !target.acceptsDictation()) {
            cancel()
            return false
        }
        phase = Phase.RECORDING
        return true
    }

    fun release(at: Long, cancelled: Boolean, current: EditorTarget?): Release {
        if (phase == Phase.DONE || phase == Phase.RELEASED) return Release.IGNORE
        val action = when {
            cancelled || at < downAt || current != target -> Release.DISCARD
            at - downAt < DELAY_MS -> Release.VOLUME
            phase == Phase.RECORDING -> Release.TRANSCRIBE
            else -> Release.DISCARD
        }
        phase = if (action == Release.TRANSCRIBE) Phase.RELEASED else Phase.DONE
        return action
    }

    fun consume(current: EditorTarget?): Boolean {
        val allowed = phase == Phase.RELEASED && target == current
        cancel()
        return allowed
    }

    fun cancel() { phase = Phase.DONE }
}
