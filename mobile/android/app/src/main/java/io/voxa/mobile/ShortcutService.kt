package io.voxa.mobile

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.widget.Toast

/**
 * User-started microphone foreground session. No audio is opened here. VolumeShortcut
 * owns each individual hold and cancels it as soon as this session ends.
 */
class ShortcutService : Service() {
    internal companion object {
        private const val CHANNEL = "voxa_volume_shortcut"
        private const val ID = 701
        private const val START = "io.voxa.mobile.START_SHORTCUT"
        private const val STOP = "io.voxa.mobile.STOP_SHORTCUT"

        // The dashboard and both services run on the same process's main thread.
        private var active: ShortcutService? = null
        val running get() = active != null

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

        fun start(context: Context) {
            if (running) return
            val error = "Open Voxa and start the shortcut while the app is visible."
            if (context !is Activity || context.isFinishing || context.isDestroyed ||
                !context.window.decorView.isShown) return feedback(context, error)
            problem(context)?.let { return feedback(context, it) }
            try {
                // The user is in a visible activity. Promote immediately in onStartCommand,
                // allowing a queued start to be cancelled safely if access is revoked first.
                context.startService(Intent(context, ShortcutService::class.java).setAction(START))
                    ?: feedback(context, error)
            } catch (_: RuntimeException) {
                // Android can deny a foreground launch when the activity loses visibility.
                feedback(context, error)
            }
        }

        fun stop(context: Context) {
            active?.finishSession() ?: context.stopService(Intent(context, ShortcutService::class.java))
        }

        fun status(message: String) {
            val service = active ?: return
            problem(service)?.let { return service.finishSession(it) }
            try {
                service.manager.notify(ID, service.notification(message))
            } catch (_: RuntimeException) {
                service.finishSession("Voxa could not show the shortcut notification.")
            }
        }
    }

    private val manager by lazy { getSystemService(NotificationManager::class.java)!! }
    private val blocks = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (active === this@ShortcutService && !notificationsAllowed(context)) finishSession()
        }
    }

    override fun onCreate() {
        super.onCreate()
        registerReceiver(blocks, IntentFilter().apply {
            addAction(NotificationManager.ACTION_APP_BLOCK_STATE_CHANGED)
            addAction(NotificationManager.ACTION_NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED)
        }, RECEIVER_NOT_EXPORTED)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action != START) {
            finishSession()
            return START_NOT_STICKY
        }
        if (active === this) return START_NOT_STICKY
        problem(this)?.let {
            finishSession(it)
            return START_NOT_STICKY
        }
        try {
            manager.createNotificationChannel(NotificationChannel(
                CHANNEL, "Volume button shortcut", NotificationManager.IMPORTANCE_LOW
            ))
            startForeground(ID, notification("Ready"), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } catch (_: RuntimeException) {
            finishSession("Could not start the shortcut. Check permissions and try again in Voxa.")
            return START_NOT_STICKY
        }
        active = this
        ShortcutState.changed()
        return START_NOT_STICKY
    }

    private fun notification(message: String): Notification {
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), flags)
        val stop = PendingIntent.getService(this, 1,
            Intent(this, ShortcutService::class.java).setAction(STOP), flags)
        val key = Prefs.volumeKey(this).title
        // Only fixed messages may reach the lock screen. Never show editor text or a transcript.
        val detail = when (message) {
            "Starting microphone…" -> "Starting microphone…"
            "Listening…" -> "Listening · Release $key to finish"
            "Transcribing…" -> "Transcribing on this phone…"
            else -> "Hold $key in a text field to dictate"
        }
        val icon = resources.getIdentifier("ic_shortcut", "drawable", packageName)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(if (icon != 0) icon else android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Voxa shortcut")
            .setContentText(detail)
            .setContentIntent(open)
            .setDeleteIntent(stop)
            .addAction(Notification.Action.Builder(null, "Stop shortcut", stop).build())
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun finishSession(error: String? = null) {
        val wasActive = active === this
        if (wasActive) active = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        if (error != null) feedback(this, error)
        else if (wasActive) ShortcutState.changed()
    }

    override fun onDestroy() {
        unregisterReceiver(blocks)
        if (active === this) {
            active = null
            ShortcutState.changed()
        }
        super.onDestroy()
    }
}
