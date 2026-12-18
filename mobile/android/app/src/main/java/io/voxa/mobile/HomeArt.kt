package io.voxa.mobile

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.content.res.ColorStateList
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.widget.TextView
import kotlin.math.roundToInt
import kotlin.math.sin

internal val homeInk = Color.rgb(19, 47, 44)
internal val homePine = Color.rgb(13, 78, 70)
internal val homeAccent = Color.rgb(18, 102, 87)
internal val homeMint = Color.rgb(157, 248, 208)
internal val homeMuted = Color.rgb(87, 108, 102)
internal val homeSoft = Color.rgb(224, 244, 234)
internal val homeLine = Color.rgb(219, 230, 224)
internal val homePaper = Color.rgb(248, 250, 247)

internal fun Context.dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()

internal fun Context.panel(fill: Int, radius: Int, stroke: Int? = null) = GradientDrawable().apply {
    cornerRadius = dp(radius).toFloat()
    setColor(fill)
    if (stroke != null) setStroke(dp(1), stroke)
}

internal fun Context.touch(fill: Int, radius: Int = 24) =
    RippleDrawable(ColorStateList.valueOf(0x338ebfaa), panel(fill, radius), panel(Color.WHITE, radius))

internal fun Context.label(title: String, sp: Int = 15, color: Int = homeInk, weight: Int = 400) =
    TextView(this).apply {
        text = title
        textSize = sp.toFloat()
        setTextColor(color)
        typeface = Typeface.create(Typeface.DEFAULT, weight, false)
        gravity = Gravity.CENTER_VERTICAL
        includeFontPadding = false
        if (weight >= 600 && sp >= 18) letterSpacing = -0.025f
    }

// Draw the five strokes of the desktop mark at any screen density.
internal class HomeMark(context: Context) : View(context) {
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap = Paint.Cap.ROUND
        strokeWidth = 43f
        color = homeMint
    }
    override fun onDraw(c: Canvas) {
        c.scale(width / 512f, height / 512f)
        c.drawLine(101f, 229f, 101f, 283f, pen)
        c.drawLine(177f, 155f, 177f, 346f, pen)
        c.drawLine(253f, 209f, 253f, 395f, pen)
        c.drawLine(329f, 125f, 329f, 302f, pen)
        c.drawLine(405f, 205f, 405f, 261f, pen)
    }
    init {
        background = context.panel(homePine, 11)
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
}

// Decorative waveform. It receives only session state, never audio.
internal class HomeVoice(context: Context) : View(context) {
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }
    private val density = resources.displayMetrics.density
    private var recording = false
    private var working = false

    fun display(listening: Boolean, busy: Boolean) {
        recording = listening
        working = busy && !recording
        contentDescription = when {
            recording -> "Stop and transcribe"
            working -> "Transcribing"
            else -> "Start dictation"
        }
        isEnabled = !working
        invalidate()
    }

    override fun getAccessibilityClassName(): CharSequence = "android.widget.Button"

    override fun onDraw(c: Canvas) {
        c.save()
        c.translate(width / 2f, height / 2f)
        c.scale(density, density)
        val animate = recording && ValueAnimator.areAnimatorsEnabled()
        val t = if (animate) SystemClock.uptimeMillis() / 270.0 else 0.0
        val count = ((width / density / 2f - 54f) / 6f).toInt().coerceIn(1, 37)
        pen.strokeWidth = 3f
        pen.color = homeMint
        for (i in 0 until count) {
            val x = 54f + i * 6f
            val falloff = 1f - i.toFloat() / count
            val h = 2f + falloff * (14 + 8 * sin(i * 1.3 + t) + 7 * sin(i * .5 - t)).toFloat()
            pen.alpha = (58 + falloff * 150).toInt()
            c.drawLine(-x, -h, -x, h, pen)
            c.drawLine(x, -h, x, h, pen)
        }
        pen.alpha = 40
        c.drawCircle(0f, 0f, 44f, pen)
        pen.color = if (recording) Color.rgb(255, 208, 182) else homeMint
        c.drawCircle(0f, 0f, if (isPressed) 34f else 37f, pen)
        pen.color = homeInk
        when {
            recording -> c.drawRoundRect(-10f, -10f, 10f, 10f, 3f, 3f, pen)
            working -> for (i in -1..1) c.drawCircle(9f * i, 0f, 2.4f, pen)
            else -> {
                pen.style = Paint.Style.STROKE
                pen.strokeWidth = 2.6f
                c.drawRoundRect(-5.5f, -15f, 5.5f, 4f, 5.5f, 5.5f, pen)
                c.drawArc(-11f, -2f, 11f, 10f, 0f, 180f, false, pen)
                c.drawLine(-11f, 4f, -11f, 0f, pen)
                c.drawLine(11f, 4f, 11f, 0f, pen)
                c.drawLine(0f, 10f, 0f, 15f, pen)
                pen.style = Paint.Style.FILL
            }
        }
        c.restore()
        if (animate) postInvalidateDelayed(40)
    }
}
