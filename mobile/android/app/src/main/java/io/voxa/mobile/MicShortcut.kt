package io.voxa.mobile

internal enum class MicShortcut(val title: String, val hint: String) {
    HOLD("Hold to talk", "Hold the mic and release to finish"),
    TAP("Tap to toggle", "Tap to start and tap again to finish"),
    BOTH("Tap or hold", "Tap for hands-free or hold to talk");

    companion object {
        fun fromStored(value: String?) = entries.firstOrNull { it.name == value } ?: BOTH
    }
}

internal enum class MicAction { NONE, START, STOP, CANCEL }

/** One press, bound to the mode and recorder state at touch-down. */
internal class MicPress {
    private var mode: MicShortcut? = null
    private var wasListening = false

    fun down(shortcut: MicShortcut, listening: Boolean): MicAction {
        mode = shortcut
        wasListening = listening
        return if (!listening && shortcut != MicShortcut.TAP) MicAction.START else MicAction.NONE
    }

    fun up(durationMs: Long, listening: Boolean): MicAction {
        val pressed = mode ?: return MicAction.NONE
        reset()
        return when {
            wasListening -> if (listening) MicAction.STOP else MicAction.NONE
            pressed == MicShortcut.TAP -> if (listening) MicAction.NONE else MicAction.START
            !listening -> MicAction.NONE // Already transcribing, e.g. at the recording limit.
            pressed == MicShortcut.HOLD || durationMs >= 400L -> MicAction.STOP
            else -> MicAction.NONE
        }
    }

    fun cancel(listening: Boolean): MicAction {
        val pressed = mode ?: return MicAction.NONE
        reset()
        return if (listening && !wasListening && pressed != MicShortcut.TAP) MicAction.CANCEL
            else MicAction.NONE
    }

    fun reset() { mode = null }
}
