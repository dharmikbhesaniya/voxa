package io.voxa.mobile

import android.accessibilityservice.AccessibilityService
import android.graphics.PixelFormat
import android.view.Gravity
import android.view.WindowManager
import android.widget.Toast

/** Non-interactive status only. The focused app keeps both input and touch. */
internal class RecordingIndicator(private val service: AccessibilityService) {
    private val windows = service.getSystemService(WindowManager::class.java)!!
    private val badge = service.label("", 15, homeMint, 600).apply {
        setPadding(service.dp(20), service.dp(12), service.dp(20), service.dp(12))
        background = service.panel(homePine, 24)
        elevation = service.dp(4).toFloat()
    }
    private val layout = WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
            or WindowManager.LayoutParams.FLAG_SECURE,
        PixelFormat.TRANSLUCENT
    ).apply {
        gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        y = service.dp(16)
    }

    fun show(message: String) {
        badge.text = when (message) {
            "Listening…" -> "●  Listening  ·  Release to type"
            "Transcribing…" -> "Voxa  ·  Transcribing…"
            else -> "Voxa  ·  Starting microphone…"
        }
        if (badge.parent != null) return
        try {
            windows.addView(badge, layout)
        } catch (_: RuntimeException) {
            if (message == "Listening…") Toast.makeText(service, message, Toast.LENGTH_SHORT).show()
        }
    }

    fun hide() {
        if (badge.parent != null) runCatching { windows.removeViewImmediate(badge) }
    }
}
