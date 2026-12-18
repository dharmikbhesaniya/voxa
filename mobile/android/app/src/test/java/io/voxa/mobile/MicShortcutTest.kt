package io.voxa.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class MicShortcutTest {
    private val press = MicPress()

    @Test fun storedChoicesRoundTripAndOlderInstallsKeepBoth() {
        for (mode in MicShortcut.entries) assertEquals(mode, MicShortcut.fromStored(mode.name))
        assertEquals(MicShortcut.BOTH, MicShortcut.fromStored(null))
        assertEquals(MicShortcut.BOTH, MicShortcut.fromStored("unknown"))
    }

    @Test fun holdStopsEvenOnQuickRelease() {
        for (duration in listOf(50L, 900L)) {
            assertEquals(MicAction.START, press.down(MicShortcut.HOLD, false))
            assertEquals(MicAction.STOP, press.up(duration, true))
        }
    }

    @Test fun tapStartsOnceOnReleaseRegardlessOfDuration() {
        for (duration in listOf(50L, 900L)) {
            assertEquals(MicAction.NONE, press.down(MicShortcut.TAP, false))
            assertEquals(MicAction.START, press.up(duration, false))
            assertEquals(MicAction.NONE, press.up(duration, true))
        }
    }

    @Test fun bothSwitchesToHoldAtExactlyFourHundredMilliseconds() {
        assertEquals(MicAction.START, press.down(MicShortcut.BOTH, false))
        assertEquals(MicAction.NONE, press.up(399, true))
        assertEquals(MicAction.NONE, press.down(MicShortcut.BOTH, true))
        assertEquals(MicAction.STOP, press.up(30, true))
        assertEquals(MicAction.START, press.down(MicShortcut.BOTH, false))
        assertEquals(MicAction.STOP, press.up(400, true))
    }

    @Test fun stopOnlyAffectsAStillListeningRecording() {
        for (mode in MicShortcut.entries) {
            assertEquals(MicAction.NONE, press.down(mode, true))
            assertEquals(MicAction.STOP, press.up(30, true))
            press.down(mode, true)
            assertEquals(MicAction.NONE, press.up(600, false))
        }
    }

    @Test fun autoStopWhileHeldDoesNotCancelTranscription() {
        for (mode in listOf(MicShortcut.HOLD, MicShortcut.BOTH)) {
            press.down(mode, false)
            assertEquals(MicAction.NONE, press.up(60_001, false))
            press.down(mode, false)
            assertEquals(MicAction.NONE, press.cancel(false))
        }
    }

    @Test fun cancelOnlyDiscardsAudioStartedByThisPress() {
        for (mode in MicShortcut.entries) {
            press.down(mode, false)
            val started = mode != MicShortcut.TAP
            assertEquals(if (started) MicAction.CANCEL else MicAction.NONE, press.cancel(started))
            assertEquals(MicAction.NONE, press.up(800, false))
            press.down(mode, true)
            assertEquals(MicAction.NONE, press.cancel(true))
            assertEquals(MicAction.NONE, press.up(50, true))
        }
    }

    @Test fun resetDisarmsPendingStartAndStopAfterFieldChanges() {
        for (mode in MicShortcut.entries) {
            press.down(mode, false)
            press.reset()
            assertEquals(MicAction.NONE, press.up(900, mode != MicShortcut.TAP))
            press.down(mode, true)
            press.reset()
            assertEquals(MicAction.NONE, press.up(90, true))
        }
    }

    @Test fun pendingTapCannotInterruptAnotherRecording() {
        press.down(MicShortcut.TAP, false)
        assertEquals(MicAction.NONE, press.up(80, true))
    }
}
