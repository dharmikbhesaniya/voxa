package io.voxa.mobile

import android.text.InputType
import io.voxa.mobile.VolumeHold.Release
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VolumeHoldTest {
    private val editor = EditorTarget(3, "example.notes", 7, 5, 5, InputType.TYPE_CLASS_TEXT)
    private val down = 12_000L

    private fun recording() = VolumeHold(editor, down).apply {
        assertTrue(begin(down + 450, editor))
    }

    private fun released() = recording().apply {
        assertEquals(Release.TRANSCRIBE, release(down + 900, false, editor))
    }

    @Test fun quickPressProducesOneVolumeStepAndDisarmsTimer() {
        val press = VolumeHold(editor, down)
        assertFalse(press.begin(down + 449, editor))
        assertEquals(Release.VOLUME, press.release(down + 449, false, editor))
        assertFalse(press.begin(down + 450, editor))
        assertEquals(Release.IGNORE, press.release(down + 500, false, editor))
        assertFalse(press.consume(editor))
    }

    @Test fun holdStartsOnceAndOnlyOneExplicitReleasePermitsInsertion() {
        val press = recording()
        assertFalse(press.begin(down + 450, editor))
        assertEquals(Release.TRANSCRIBE, press.release(down + 450, false, editor))
        assertEquals(Release.IGNORE, press.release(down + 600, false, editor))
        assertTrue(press.consume(editor))
        assertFalse(press.consume(editor))
        assertFalse(recording().consume(editor))
    }

    @Test fun eventTimeDecidesWhenTimerAndReleaseAreQueuedOutOfOrder() {
        val lateTimer = VolumeHold(editor, down)
        assertEquals(Release.DISCARD, lateTimer.release(down + 900, false, editor))
        assertFalse(lateTimer.begin(down + 950, editor))
        assertFalse(lateTimer.consume(editor))

        val earlyRelease = recording()
        assertEquals(Release.VOLUME, earlyRelease.release(down + 449, false, editor))
        assertFalse(earlyRelease.consume(editor))
        assertEquals(Release.DISCARD, recording().release(down - 1, false, editor))
    }

    @Test fun cancellationIsFinalWhileWaitingRecordingOrProcessing() {
        for (press in listOf(VolumeHold(editor, down), recording(), released())) {
            press.cancel()
            assertFalse(press.begin(down + 999, editor))
            assertEquals(Release.IGNORE, press.release(down + 1000, false, editor))
            assertFalse(press.consume(editor))
        }
    }

    @Test fun cancelledKeyUpNeverAdjustsVolumeOrInserts() {
        val quick = VolumeHold(editor, down)
        assertEquals(Release.DISCARD, quick.release(down + 100, true, editor))
        val held = recording()
        assertEquals(Release.DISCARD, held.release(down + 700, true, editor))
        assertFalse(held.consume(editor))
    }

    @Test fun losingTheOriginalEditorAtAnyStageDisarmsThePress() {
        for (changed in listOf(null, editor.copy(start = 4), editor.copy(end = 6),
            editor.copy(packageName = "example.other"), editor.copy(field = 8),
            editor.copy(generation = 4), editor.copy(inputType = InputType.TYPE_CLASS_NUMBER))) {
            val waiting = VolumeHold(editor, down)
            assertFalse(waiting.begin(down + 450, changed))
            assertFalse(waiting.begin(down + 500, editor))
            val held = recording()
            assertEquals(Release.DISCARD, held.release(down + 900, false, changed))
            assertFalse(held.consume(editor))
            val processing = released()
            assertFalse(processing.consume(changed))
            assertFalse(processing.consume(editor))
        }
    }

    @Test fun unsupportedEditorsCannotStartRecording() {
        val text = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
        assertTrue(editor.copy(inputType = text).acceptsDictation())
        val invalidTypes = listOf(InputType.TYPE_NULL, InputType.TYPE_CLASS_NUMBER,
            InputType.TYPE_CLASS_PHONE, InputType.TYPE_CLASS_DATETIME,
            text or InputType.TYPE_TEXT_VARIATION_PASSWORD,
            text or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
            text or InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD)
        val missing = listOf(editor.copy(packageName = null), editor.copy(packageName = " "),
            editor.copy(start = -1), editor.copy(end = -1))
        for (invalid in missing + invalidTypes.map { editor.copy(inputType = it) }) {
            assertFalse(invalid.acceptsDictation())
            assertFalse(VolumeHold(invalid, down).begin(down + 450, invalid))
        }
    }
}
