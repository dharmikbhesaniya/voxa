package io.voxa.mobile

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.widget.Toast

/** All state transitions run on the main thread shared with VolumeShortcut. */
class ShortcutService : Service() {
    internal companion object {
        private const val CHANNEL = "voxa_volume_shortcut"
        private const val ID = 701
        private const val START = "io.voxa.mobile.START_SHORTCUT"
        private const val STOP = "io.voxa.mobile.STOP_SHORTCUT"
        private const val HOLD = "io.voxa.mobile.SHORTCUT_HOLD"
        private const val RESUME = "io.voxa.mobile.RESUME_SHORTCUT"

        private var active: ShortcutService? = null
        private var standby = false
        private var startRequested = false
        var needsResume = false
            private set
        val foreground get() = active != null
        val running get() = foreground || standby

        fun notificationsAllowed(context: Context): Boolean {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return false
            return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED && manager.areNotificationsEnabled() &&
                manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
        }

        private fun problem(context: Context): String? = when {
            Prefs.volumeKey(context) == VolumeKey.OFF -> "Choose a volume button in Voxa."
            !VolumeShortcut.connected -> "Enable the Voxa shortcut in Accessibility settings."
            context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) !=
                PackageManager.PERMISSION_GRANTED -> "Allow microphone access in Voxa."
            !notificationsAllowed(context) -> "Enable Voxa shortcut notifications in Settings."
            else -> null
        }

        private fun feedback(context: Context, message: String) {
            Toast.makeText(context, message, Toast.LENGTH_LONG).show()
            ShortcutState.changed()
        }

        private fun request(context: Context, action: String) = try {
            context.startService(Intent(context, ShortcutService::class.java).setAction(action)) != null
        } catch (_: RuntimeException) {
            false
        }

        fun start(context: Context) {
            if (running || startRequested) return
            val error = "Open Voxa and start the shortcut while the app is visible."
            if (context !is Activity || context.isFinishing || context.isDestroyed ||
                !context.window.decorView.isShown) return feedback(context, error)
            problem(context)?.let { return feedback(context, it) }
            startRequested = true
            if (!request(context, START)) {
                startRequested = false
                feedback(context, error)
            }
        }

        // Android reconnects the non-direct-boot-aware Accessibility service after
        // unlock. Restore only idle key handling. No microphone or FGS at boot.
        fun restore(context: Context) {
            if (running || startRequested) return
            if (!Prefs.restartDue(context)) {
                // A regular standby notification may outlive a killed process.
                context.getSystemService(NotificationManager::class.java)?.cancel(ID)
                return
            }
            if (problem(context) != null || !notify(context, "Ready")) {
                Prefs.rememberShortcut(context, false)
                return
            }
            standby = true
            Prefs.rememberShortcut(context, true)
            ShortcutState.changed()
        }

        // Only called by a deliberate long press in a supported, unlocked editor.
        fun prepare(context: Context) {
            if (!standby) return
            if (problem(context) != null) return stop(context)
            if (needsResume || !request(context, HOLD)) prompt(context)
        }

        private fun prompt(context: Context) {
            needsResume = true
            if (!notify(context, "Resume")) return stop(context)
            feedback(context, "Tap Resume in the Voxa notification, then hold the button again.")
        }

        fun stop(context: Context) {
            Prefs.rememberShortcut(context, false)
            disconnect(context)
        }

        // Android may tear down both services during shutdown. Only an explicit
        // stop, lost prerequisites or a changed button revokes the saved request.
        fun disconnect(context: Context) {
            val service = active
            val changed = running || startRequested
            active = null
            standby = false
            needsResume = false
            startRequested = false
            service?.stopForeground(STOP_FOREGROUND_REMOVE)
            context.stopService(Intent(context, ShortcutService::class.java))
            context.getSystemService(NotificationManager::class.java)?.cancel(ID)
            if (changed) ShortcutState.changed()
        }

        fun status(message: String) {
            val service = active ?: return
            if (problem(service) != null || !notify(service, message)) stop(service)
        }

        private fun notify(context: Context, message: String): Boolean = try {
            context.getSystemService(NotificationManager::class.java)!!.notify(ID, notification(context, message))
            true
        } catch (_: RuntimeException) {
            false
        }

        private fun notification(context: Context, message: String): Notification = with(context) {
            val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), flags)
            val stop = PendingIntent.getService(this, 1,
                Intent(this, ShortcutService::class.java).setAction(STOP), flags)
            val resume = if (message == "Resume") PendingIntent.getService(this, 2,
                Intent(this, ShortcutService::class.java).setAction(RESUME), flags) else null
            val key = Prefs.volumeKey(this).title
            val detail = when (message) {
                "Starting microphone…" -> "Starting microphone…"
                "Listening…" -> "Listening · Release $key to finish"
                "Transcribing…" -> "Transcribing on this phone…"
                "Resume" -> "Tap Resume to enable dictation on this phone"
                else -> "Hold $key in a text field to dictate"
            }
            val icon = resources.getIdentifier("ic_shortcut", "drawable", packageName)
            Notification.Builder(this, CHANNEL)
                .setSmallIcon(if (icon != 0) icon else android.R.drawable.ic_btn_speak_now)
                .setContentTitle("Voxa shortcut")
                .setContentText(detail)
                .setContentIntent(resume ?: open)
                .setDeleteIntent(stop)
                .apply {
                    if (resume != null) addAction(Notification.Action.Builder(null, "Resume", resume).build())
                }
                .addAction(Notification.Action.Builder(null, "Stop shortcut", stop).build())
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setOngoing(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                .build()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action == STOP) {
            stop(this)
            return START_NOT_STICKY
        }
        if (active === this) return START_NOT_STICKY
        val authorized = when (action) {
            START -> startRequested
            HOLD -> standby && !needsResume
            RESUME -> standby && needsResume
            else -> false
        }
        if (!authorized) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        startRequested = false
        problem(this)?.let {
            stop(this)
            feedback(this, it)
            return START_NOT_STICKY
        }
        try {
            getSystemService(NotificationManager::class.java)!!.createNotificationChannel(
                NotificationChannel(CHANNEL, "Volume button shortcut", NotificationManager.IMPORTANCE_LOW))
            startForeground(ID, notification(this, "Ready"), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            // Some system restrictions silently ignore foreground promotion.
            check(foregroundServiceType and ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE != 0)
        } catch (_: RuntimeException) {
            stopSelf(startId)
            if (action == HOLD) prompt(this) else {
                stop(this)
                feedback(this, "Could not start the shortcut. Check permissions and try again in Voxa.")
            }
            return START_NOT_STICKY
        }
        active = this
        standby = false
        needsResume = false
        Prefs.rememberShortcut(this, true)
        ShortcutState.changed()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (active === this) {
            active = null
            ShortcutState.changed()
        }
        super.onDestroy()
    }
}
