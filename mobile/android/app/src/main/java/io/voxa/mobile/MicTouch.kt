package io.voxa.mobile

import android.graphics.Rect
import android.view.MotionEvent
import android.view.View

/** Share touch handling across the app and IME. A click from assistive input always toggles. */
internal class MicTouch(
    private val view: View,
    private val listening: () -> Boolean,
    private val start: () -> Unit,
    private val stop: () -> Unit,
    private val cancel: () -> Unit,
) : View.OnTouchListener {
    private val press = MicPress()
    private val bounds = Rect()

    init {
        view.setOnClickListener { if (listening()) stop() else start() }
        view.setOnTouchListener(this)
    }

    fun reset() {
        press.reset()
        if (view.isPressed) {
            view.isPressed = false
            view.parent?.requestDisallowInterceptTouchEvent(false)
        }
    }

    override fun onTouch(v: View, event: MotionEvent): Boolean {
        val action = when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                // The recording controls can move as the keyboard or timer appears.
                val xy = IntArray(2)
                v.getLocationOnScreen(xy)
                bounds.set(xy[0], xy[1], xy[0] + v.width, xy[1] + v.height)
                bounds.inset(-v.context.dp(18), -v.context.dp(18))
                v.parent?.requestDisallowInterceptTouchEvent(true)
                v.isPressed = true
                press.down(Prefs.shortcut(v.context), listening())
            }
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> press.cancel(listening())
            MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP -> {
                if (!bounds.contains(event.rawX.toInt(), event.rawY.toInt())) press.cancel(listening())
                else if (event.actionMasked == MotionEvent.ACTION_UP)
                    press.up(event.eventTime - event.downTime, listening())
                else return true
            }
            else -> return true
        }
        if (event.actionMasked != MotionEvent.ACTION_DOWN) reset()
        when (action) {
            MicAction.START -> start()
            MicAction.STOP -> stop()
            MicAction.CANCEL -> cancel()
            MicAction.NONE -> Unit
        }
        return true
    }
}
