package io.voxa.mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShortcutRestartTest {
    private val armed = ShortcutRestart(enabled = true, armedKey = "UP", lastBoot = 15)

    @Test fun restoresThePreviouslyStartedButtonOnANewBoot() {
        assertTrue(armed.due(VolumeKey.UP, 16))
        assertTrue(armed.copy(armedKey = "DOWN").due(VolumeKey.DOWN, 18))
    }

    @Test fun oldOrStoppedInstallWithOnlyASelectedButtonDoesNotStart() {
        assertFalse(armed.copy(armedKey = null).due(VolumeKey.UP, 16))
        assertFalse(armed.copy(enabled = false).due(VolumeKey.UP, 16))
        assertFalse(armed.copy(armedKey = "unknown").due(VolumeKey.UP, 16))
    }

    @Test fun keyChangeAndOffCancelTheRequest() {
        assertFalse(armed.due(VolumeKey.DOWN, 16))
        assertFalse(armed.due(VolumeKey.OFF, 16))
        assertFalse(armed.copy(armedKey = "OFF").due(VolumeKey.OFF, 16))
    }

    @Test fun duplicateConnectionsAndSameBootProcessRestartsStayIdle() {
        assertFalse(armed.due(VolumeKey.UP, 15))
        assertFalse(armed.copy(lastBoot = 16).due(VolumeKey.UP, 16))
    }

    @Test fun unknownOrInvalidBootCountCannotStartTheShortcut() {
        assertFalse(armed.due(VolumeKey.UP, -1))
        assertFalse(armed.due(VolumeKey.UP, 9))
        assertFalse(armed.copy(lastBoot = -1).due(VolumeKey.UP, 16))
    }
}
