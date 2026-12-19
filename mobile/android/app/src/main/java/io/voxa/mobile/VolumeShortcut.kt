package io.voxa.mobile

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.accessibilityservice.InputMethod
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import android.view.inputmethod.EditorInfo
import android.widget.Toast

/**
 * Android 13's accessibility input method shares the active editor with the user's
 * keyboard. No accessibility node tree, screen text, clipboard or key history.
 */
class VolumeShortcut : AccessibilityService() {
    companion object {
        var connected = false
            private set
        private const val FLAGS = AccessibilityServiceInfo.FLAG_INPUT_METHOD_EDITOR or
            AccessibilityServiceInfo.FLAG_REQUEST_FILTER_KEY_EVENTS
    }

    private class Press(
        val hold: VolumeHold,
        val target: EditorTarget,
        val input: InputMethod.AccessibilityInputConnection,
    ) {
        var waitingForService = false
        var engine: Dictation? = null
    }

    private val main = Handler(Looper.getMainLooper())
    private val power by lazy { getSystemService(PowerManager::class.java)!! }
    private val lock by lazy { getSystemService(KeyguardManager::class.java)!! }
    private val audio by lazy { getSystemService(AudioManager::class.java)!! }
    private val indicator by lazy { RecordingIndicator(this) }
    private var enabledKey = VolumeKey.OFF
    private var press: Press? = null
    private var generation = 0L
    private var selectionStart = -1
    private var selectionEnd = -1
    // Keep ownership through key-up even if the editor changes mid-press.
    private var heldDevice: Int? = null
    private val stateChanged: () -> Unit = {
        configure()
        val p = press
        if (p != null && p.waitingForService) {
            when {
                ShortcutService.needsResume -> discard()
                ShortcutService.foreground -> startRecording(p)
            }
        }
    }
    private val systemChanges = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_SCREEN_OFF) discard()
            else if (!ShortcutService.notificationsAllowed(context)) ShortcutService.stop(context)
        }
    }

    override fun onCreate() {
        super.onCreate()
        registerReceiver(systemChanges, IntentFilter(Intent.ACTION_SCREEN_OFF).apply {
            addAction(NotificationManager.ACTION_APP_BLOCK_STATE_CHANGED)
            addAction(NotificationManager.ACTION_NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED)
        }, RECEIVER_NOT_EXPORTED)
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        connected = true
        ShortcutState.add(stateChanged)
        ShortcutService.restore(this)
        ShortcutState.changed()
    }

    private fun configure() {
        val wanted = if (connected && ShortcutService.running) Prefs.volumeKey(this) else VolumeKey.OFF
        val info = serviceInfo ?: return
        val expected = if (wanted == VolumeKey.OFF) 0 else FLAGS
        if (wanted == enabledKey && info.flags and FLAGS == expected) return
        discard()
        heldDevice = null
        enabledKey = wanted
        info.flags = (info.flags and FLAGS.inv()) or expected
        try {
            serviceInfo = info
        } catch (_: RuntimeException) {
            enabledKey = VolumeKey.OFF
            if (ShortcutService.running) {
                ShortcutService.stop(this)
                toast("Shortcut unavailable. Check Android Accessibility settings.")
            }
        }
    }

    override fun onCreateInputMethod(): InputMethod = object : InputMethod(this) {
        override fun onStartInput(attribute: EditorInfo, restarting: Boolean) {
            if (inputMethod !== this) return
            changedEditor(attribute.initialSelStart, attribute.initialSelEnd)
        }

        override fun onFinishInput() {
            if (inputMethod === this) changedEditor(-1, -1)
        }

        override fun onUpdateSelection(
            oldSelStart: Int, oldSelEnd: Int, newSelStart: Int, newSelEnd: Int,
            candidatesStart: Int, candidatesEnd: Int,
        ) {
            if (inputMethod !== this) return
            // Some Android releases misreport the previous selection start.
            if (newSelStart != selectionStart || newSelEnd != selectionEnd) {
                changedEditor(newSelStart, newSelEnd)
            }
        }
    }

    private fun changedEditor(start: Int, end: Int) {
        generation++
        selectionStart = start
        selectionEnd = end
        discard()
    }

    private fun usable() = power.isInteractive && !lock.isKeyguardLocked &&
        audio.mode == AudioManager.MODE_NORMAL

    private fun target(): EditorTarget? {
        if (enabledKey == VolumeKey.OFF || !ShortcutService.running || !usable()) return null
        val editor = inputMethod ?: return null
        if (!editor.currentInputStarted || editor.currentInputConnection == null) return null
        val info = editor.currentInputEditorInfo ?: return null
        return EditorTarget(generation, info.packageName, info.fieldId, selectionStart,
            selectionEnd, info.inputType).takeIf { it.acceptsDictation() }
    }

    override fun onKeyEvent(event: KeyEvent): Boolean {
        val key = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> VolumeKey.UP
            KeyEvent.KEYCODE_VOLUME_DOWN -> VolumeKey.DOWN
            else -> return false
        }
        if (key != enabledKey) return false
        if (event.action == KeyEvent.ACTION_UP) {
            if (heldDevice != event.deviceId) return false
            heldDevice = null
            release(event, key)
            return true
        }
        if (event.action != KeyEvent.ACTION_DOWN) return false
        if (event.repeatCount > 0) return heldDevice == event.deviceId
        if (heldDevice != null) {
            if (heldDevice != event.deviceId) return false
            // Recover from an interrupted stream with no up event.
            discard()
            heldDevice = null
        }
        if (event.isCanceled || press != null) return false
        val target = target() ?: return false
        // Android returns a fresh connection wrapper for each getter. Keep the original.
        val connection = inputMethod?.currentInputConnection ?: return false
        press = Press(VolumeHold(target, event.downTime), target, connection)
        heldDevice = event.deviceId
        // System volume chords can delay dispatch. Use the original event clock.
        main.postDelayed(begin, (event.downTime + VolumeHold.DELAY_MS - SystemClock.uptimeMillis())
            .coerceAtLeast(0))
        return true
    }

    private val begin = Runnable {
        val p = press ?: return@Runnable
        if (!p.hold.begin(SystemClock.uptimeMillis(), target())) {
            discard()
            return@Runnable
        }
        main.postDelayed(missingRelease, 62_000)
        if (ShortcutService.foreground) startRecording(p)
        else {
            p.waitingForService = true
            ShortcutService.prepare(this)
        }
    }

    private fun startRecording(p: Press) {
        p.waitingForService = false
        // The first hold after unlock can require an asynchronous promotion.
        // A released button or a changed editor must never trigger late capture.
        if (heldDevice == null || p.target != target()) {
            discard()
            return
        }
        val engine = Dictation(this, { message ->
            if (press === p) {
                if (p.engine?.busy == true) {
                    ShortcutService.status(message)
                    if (press === p) indicator.show(message)
                } else {
                    discard()
                    if (message != "Ready") toast(message)
                }
            }
        }, { text ->
            if (press === p) {
                val deliver = p.hold.consume(target())
                discard()
                // One request only. No retries, synthetic Enter or clipboard fallback.
                if (deliver && text.isNotBlank()) {
                    try {
                        p.input.commitText(text, 1, null)
                    } catch (_: RuntimeException) {
                        toast("This field could not accept dictation.")
                    }
                }
            }
        })
        p.engine = engine
        engine.start()
    }

    private val missingRelease = Runnable { discard() }

    private fun release(event: KeyEvent, key: VolumeKey) {
        main.removeCallbacks(begin)
        main.removeCallbacks(missingRelease)
        val p = press ?: return
        when (p.hold.release(event.eventTime, event.isCanceled, target())) {
            VolumeHold.Release.VOLUME -> {
                discard()
                val step = if (key == VolumeKey.UP) AudioManager.ADJUST_RAISE else AudioManager.ADJUST_LOWER
                try {
                    audio.adjustVolume(step, AudioManager.FLAG_SHOW_UI)
                } catch (_: SecurityException) {
                    toast("Android blocked the volume change.")
                }
            }
            VolumeHold.Release.TRANSCRIBE -> p.engine?.stop() ?: discard()
            VolumeHold.Release.DISCARD -> discard()
            VolumeHold.Release.IGNORE -> Unit
        }
    }

    private fun discard() {
        val old = press ?: return
        press = null
        main.removeCallbacks(begin)
        main.removeCallbacks(missingRelease)
        old.hold.cancel()
        old.engine?.close()
        if (old.engine != null) {
            indicator.hide()
            ShortcutService.status("Ready")
        }
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = discard()

    private fun disconnect() {
        ShortcutState.remove(stateChanged)
        enabledKey = VolumeKey.OFF
        heldDevice = null
        connected = false
        if (ShortcutService.running) ShortcutService.disconnect(this)
        discard()
        ShortcutState.changed()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        disconnect()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        disconnect()
        unregisterReceiver(systemChanges)
        super.onDestroy()
    }
}
