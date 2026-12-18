package io.voxa.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.content.res.ColorStateList
import android.inputmethodservice.InputMethodService
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.TextUtils
import android.text.method.ScrollingMovementMethod
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.roundToInt

/** A visible, opt-in IME. Only track editor metadata and selection offsets, never field text. */
class VoxaKeyboard : InputMethodService() {
    private val handler = Handler(Looper.getMainLooper())
    private val pine = Color.rgb(13, 38, 36)
    private val keyColor = Color.rgb(40, 66, 63)
    private val toolColor = Color.rgb(26, 53, 50)
    private val mint = Color.rgb(151, 245, 205)
    private val pale = Color.rgb(193, 218, 210)
    private val peach = Color.rgb(255, 200, 169)
    private lateinit var status: TextView
    private lateinit var mic: TextView
    private lateinit var language: TextView
    private lateinit var cancel: TextView
    private lateinit var insert: TextView
    private lateinit var keys: LinearLayout
    private var compact = false
    private var symbols = false
    private var shifted = false
    private var start = -1
    private var end = -1
    private var session: Session? = null

    private class Session(
        val input: InputConnection,
        val packageName: String?,
        val field: Int,
        val start: Int,
        val end: Int,
        val language: String,
    ) {
        var engine: Dictation? = null
        var review: String? = null
    }

    private fun eligible(info: EditorInfo?): Boolean {
        val type = info?.inputType ?: return false
        if ((type and InputType.TYPE_MASK_CLASS) != InputType.TYPE_CLASS_TEXT) return false
        return when (type and InputType.TYPE_MASK_VARIATION) {
            InputType.TYPE_TEXT_VARIATION_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD -> false
            else -> true
        }
    }

    private fun permitted() =
        checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun sameField(s: Session): Boolean {
        val editor = currentInputEditorInfo ?: return false
        return session === s && isInputViewShown && currentInputStarted &&
            currentInputConnection === s.input && editor.fieldId == s.field &&
            editor.packageName == s.packageName && eligible(editor) &&
            start == s.start && end == s.end
    }

    // Drop ownership before calling the engine. Late callbacks after close cannot insert.
    private fun endSession(message: String? = null) {
        val active = session
        session = null
        active?.review = null
        handler.removeCallbacks(expire)
        active?.engine?.close()
        if (::status.isInitialized) render(message)
    }

    private val expire = Runnable { endSession("Transcript expired") }

    private fun wrongScript(language: String, text: String): Boolean = when (language) {
        "Hindi" -> text.none { it in '\u0900'..'\u097f' }
        "Gujarati" -> text.none { it in '\u0a80'..'\u0aff' }
        else -> false
    }

    private fun begin() {
        if (session != null || !isInputViewShown) return
        val info = currentInputEditorInfo ?: return
        val input = currentInputConnection ?: return
        if (!eligible(info)) return
        if (!permitted()) {
            openApp()
            return
        }
        val s = Session(input, info.packageName, info.fieldId, start, end, Prefs.language(this))
        session = s
        val engine = Dictation(this, { message ->
            if (session === s && s.review == null) {
                val source = s.engine
                if (source != null && !source.busy && !source.listening) endSession(message)
                else render(message)
            }
        }, { result ->
            if (session === s && s.review == null) {
                when {
                    !sameField(s) -> endSession("Field changed. Dictation cancelled.")
                    result.isBlank() -> endSession("No speech heard. Try again.")
                    s.start < 0 || s.end < 0 || s.packageName.isNullOrEmpty() ||
                        wrongScript(s.language, result) -> {
                        // An unreported cursor or unexpected script requires a separate user action.
                        s.review = result
                        val finished = s.engine
                        s.engine = null
                        finished?.close()
                        render("Review before inserting\n$result")
                        handler.postDelayed(expire, 30_000)
                    }
                    else -> deliver(s, result)
                }
            }
        })
        s.engine = engine
        render("Starting microphone…")
        engine.start()
    }

    private fun deliver(s: Session, text: String) {
        if (!sameField(s)) {
            endSession("Field changed. Dictation cancelled.")
            return
        }
        // Consume exactly once. Never retry a dispatch, press Enter, or access the clipboard.
        endSession()
        val accepted = runCatching { s.input.commitText(text, 1) }.getOrDefault(false)
        if (!accepted) render("This editor could not accept dictation")
    }

    private fun toggle() {
        val active = session
        when {
            active == null -> begin()
            active.engine?.listening == true -> active.engine?.stop()
            else -> endSession("Cancelled")
        }
    }

    private fun openApp() {
        endSession()
        try {
            startActivity(Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
        } catch (_: SecurityException) {
            render("Open Voxa from your home screen")
        }
    }

    override fun onEvaluateFullscreenMode() = false

    override fun onStartInput(attribute: EditorInfo?, restarting: Boolean) {
        resetInput()
        super.onStartInput(attribute, restarting)
        start = attribute?.initialSelStart ?: -1
        end = attribute?.initialSelEnd ?: -1
        shifted = false
        symbols = when ((attribute?.inputType ?: 0) and InputType.TYPE_MASK_CLASS) {
            InputType.TYPE_CLASS_NUMBER, InputType.TYPE_CLASS_PHONE, InputType.TYPE_CLASS_DATETIME -> true
            else -> false
        }
    }

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        resetInput()
        if (::keys.isInitialized) drawKeys()
    }

    override fun onUpdateSelection(
        oldSelStart: Int, oldSelEnd: Int, newSelStart: Int, newSelEnd: Int,
        candidatesStart: Int, candidatesEnd: Int,
    ) {
        super.onUpdateSelection(oldSelStart, oldSelEnd, newSelStart, newSelEnd, candidatesStart, candidatesEnd)
        if (session != null && (newSelStart != start || newSelEnd != end ||
                oldSelStart != newSelStart || oldSelEnd != newSelEnd)) {
            endSession("Cursor moved. Dictation cancelled.")
        }
        start = newSelStart
        end = newSelEnd
    }

    private fun resetInput() {
        stopDelete()
        endSession()
    }

    override fun onFinishInputView(finishingInput: Boolean) {
        resetInput()
        super.onFinishInputView(finishingInput)
    }

    override fun onFinishInput() {
        resetInput()
        super.onFinishInput()
    }

    override fun onWindowHidden() {
        resetInput()
        super.onWindowHidden()
    }

    override fun onDestroy() {
        resetInput()
        super.onDestroy()
    }

    private fun dp(n: Int) = (n * resources.displayMetrics.density).roundToInt()

    private fun View.fill(color: Int, radius: Int = 8) {
        val shape = GradientDrawable().apply {
            setColor(color)
            cornerRadius = dp(radius).toFloat()
        }
        background = RippleDrawable(ColorStateList.valueOf(0x33ffffff), shape, null)
    }

    private fun button(label: String, description: String, size: Int, color: Int, click: () -> Unit) =
        TextView(this).apply {
            text = label
            contentDescription = description
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, size.toFloat())
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.END
            includeFontPadding = false
            isFocusable = false
            fill(color)
            setOnClickListener { click() }
        }

    private fun LinearLayout.cell(view: View, weight: Float, gap: Int = 2) {
        val params = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight)
        params.setMargins(dp(gap), dp(gap), dp(gap), dp(gap))
        addView(view, params)
    }

    private fun LinearLayout.row(height: Int): LinearLayout {
        val line = LinearLayout(this@VoxaKeyboard).apply { gravity = Gravity.CENTER }
        addView(line, ViewGroup.LayoutParams.MATCH_PARENT, dp(height))
        return line
    }

    override fun onCreateInputView(): View {
        compact = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_LTR
            setBackgroundColor(pine)
            setPadding(dp(4), dp(5), dp(4), dp(4))
            setOnApplyWindowInsetsListener { v, insets ->
                val edges = insets.getInsets(WindowInsets.Type.displayCutout() or WindowInsets.Type.navigationBars())
                v.setPadding(edges.left + dp(4), dp(5), edges.right + dp(4), edges.bottom + dp(4))
                insets
            }
        }
        val controls = root.row(if (compact) 40 else 50)
        val brand = object : View(this) {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                strokeCap = Paint.Cap.ROUND
                color = mint
            }
            override fun onDraw(canvas: Canvas) {
                val unit = minOf(width, height) * 0.113f
                paint.strokeWidth = unit * 0.61f
                floatArrayOf(1f, 1.9f, 2.8f, 1.45f, 2f).forEachIndexed { i, amplitude ->
                    val x = width / 2f + (i - 2) * unit * 1.13f
                    canvas.drawLine(x, height / 2f - unit * amplitude, x, height / 2f + unit * amplitude, paint)
                }
            }
        }.apply {
            contentDescription = "Open Voxa settings"
            setOnClickListener { openApp() }
        }
        controls.cell(brand, 1.2f)
        language = button("", "Change language", 13, toolColor) {
            if (session == null) {
                Prefs.cycleLanguage(this)
                render()
            }
        }
        controls.cell(language, 3.3f)
        mic = button("Hold to talk", "Start dictation", 15, mint) { toggle() }.apply {
            typeface = Typeface.DEFAULT_BOLD
            setOnTouchListener(MicGesture())
        }
        controls.cell(mic, 5f)
        cancel = button("×", "Cancel dictation", 26, toolColor) { endSession("Cancelled") }
        controls.cell(cancel, 1.4f)
        insert = button("Insert", "Insert transcript", 14, mint) {
            session?.let { s -> s.review?.let { deliver(s, it) } }
        }.apply { setTextColor(pine) }
        controls.cell(insert, 3f)
        status = TextView(this).apply {
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.CENTER
            setTextColor(pale)
            textSize = 12f
            setPadding(dp(6), 0, dp(6), 0)
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        root.addView(status, ViewGroup.LayoutParams.MATCH_PARENT, dp(if (compact) 19 else 26))
        keys = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(keys, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        render()
        drawKeys()
        return root
    }

    private fun render(message: String? = null) {
        val allowed = eligible(currentInputEditorInfo)
        val active = session
        val review = active?.review != null
        val listening = active?.engine?.listening == true
        val ready = permitted()
        val name = Prefs.language(this)
        language.text = "$name  ›"
        language.contentDescription = "Change language, currently $name"
        language.isEnabled = active == null
        language.alpha = if (active == null) 1f else .65f
        cancel.visibility = if (active == null) View.GONE else View.VISIBLE
        insert.visibility = if (review) View.VISIBLE else View.GONE
        mic.visibility = if (review) View.GONE else View.VISIBLE
        mic.isEnabled = allowed
        mic.text = when {
            !allowed -> "Typing only"
            !ready -> "Allow mic"
            listening -> "●  Stop"
            active != null -> "Cancel"
            else -> "Hold to talk"
        }
        mic.contentDescription = mic.text
        mic.fill(when {
            !allowed -> toolColor
            listening -> peach
            else -> mint
        }, 12)
        mic.setTextColor(if (allowed) pine else pale)
        val statusLines = if (review) 3 else 1
        if (status.maxLines != statusLines) {
            status.setSingleLine(!review)
            status.maxLines = statusLines
            status.ellipsize = if (review) null else TextUtils.TruncateAt.END
            status.movementMethod = if (review) ScrollingMovementMethod.getInstance() else null
            status.isFocusable = false
            status.layoutParams = status.layoutParams.apply {
                height = dp(if (review) 57 else if (compact) 19 else 26)
            }
            status.scrollTo(0, 0)
        }
        status.text = message ?: when {
            !allowed -> "Voice input is off for this field"
            !ready -> "Tap Allow mic to set up Voxa"
            else -> "Tap for hands-free  ·  Hold and release to dictate"
        }
    }

    private inner class MicGesture : View.OnTouchListener {
        private var started: Session? = null
        private var existing: Session? = null

        override fun onTouch(view: View, event: MotionEvent): Boolean {
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    if (!view.isEnabled) return false
                    existing = session
                    if (existing == null) begin()
                    started = session
                    view.isPressed = true
                }
                MotionEvent.ACTION_MOVE -> {
                    if (event.y < -dp(18) || event.y > view.height + dp(18) ||
                        event.x < -dp(30) || event.x > view.width * 1.33f + dp(12)) discard(view)
                }
                MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> discard(view)
                MotionEvent.ACTION_UP -> {
                    view.isPressed = false
                    val pressed = started
                    started = null
                    if (pressed != null && session === pressed &&
                        (existing != null || event.eventTime - event.downTime >= 400)) {
                        toggle()
                    }
                    existing = null
                }
            }
            return true
        }

        private fun discard(view: View) {
            view.isPressed = false
            if (started != null && session === started) endSession("Cancelled")
            existing = null
            started = null
        }
    }

    private fun manual(action: () -> Unit) {
        if (session != null) endSession("Cancelled")
        action()
    }

    private fun type(text: String) = manual {
        currentInputConnection?.commitText(text, 1)
        if (shifted && !symbols) {
            shifted = false
            drawKeys()
        }
    }

    private fun delete() = manual {
        if (start >= 0 && end >= 0 && start != end) currentInputConnection?.commitText("", 1)
        else currentInputConnection?.deleteSurroundingTextInCodePoints(1, 0)
    }

    private var heldDelete: View? = null

    private fun stopDelete() {
        heldDelete = null
        handler.removeCallbacks(repeatDelete)
    }

    private val repeatDelete = object : Runnable {
        override fun run() {
            if (heldDelete?.isPressed != true || !isInputViewShown) return
            delete()
            handler.postDelayed(this, 75)
        }
    }

    private fun drawKeys() {
        stopDelete()
        keys.removeAllViews()
        val height = if (compact) 36 else 48
        val rows = when {
            !symbols -> listOf("qwertyuiop", "asdfghjkl", "zxcvbnm")
            !shifted -> listOf("1234567890", "@#\$%&-+()", "!?'/\":;")
            else -> listOf("~`|•√π÷×{}","^°_=\\[]<>", "€£₹¥*:,")
        }
        for ((index, chars) in rows.withIndex()) {
            val row = keys.row(height)
            if (index == 1) row.cell(View(this), .5f, 0)
            if (index == 2) {
                val label = if (symbols) (if (shifted) "123" else "=\\<") else "⇧"
                row.cell(button(label, "Shift", 16, if (shifted) mint else toolColor) {
                    shifted = !shifted
                    drawKeys()
                }.apply { if (shifted) setTextColor(pine) }, 1.5f)
            }
            for (c in chars) {
                val value = if (shifted && !symbols) c.uppercaseChar().toString() else c.toString()
                row.cell(button(value, value, 19, keyColor) { type(value) }, 1f)
            }
            if (index == 1) row.cell(View(this), .5f, 0)
            if (index == 2) {
                val backspace = button("⌫", "Backspace", 20, toolColor) { delete() }
                backspace.setOnLongClickListener {
                    heldDelete = it
                    if (it.isPressed) repeatDelete.run() else delete()
                    true
                }
                backspace.setOnTouchListener { _, event ->
                    if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL)
                        stopDelete()
                    false
                }
                row.cell(backspace, 1.5f)
            }
        }
        keys.row(height).apply {
            cell(button(if (symbols) "ABC" else "?123", "Letters or symbols", 14, toolColor) {
                symbols = !symbols
                shifted = false
                drawKeys()
            }, 1.5f)
            cell(button("⌨", "Switch keyboard", 20, toolColor) {
                resetInput()
                getSystemService(InputMethodManager::class.java)?.showInputMethodPicker()
            }, 1.3f)
            cell(button(",", "Comma", 20, keyColor) { type(",") }, 1f)
            cell(button("space", "Space", 14, keyColor) { type(" ") }.apply { setTextColor(pale) }, 3.5f)
            cell(button(".", "Period", 20, keyColor) { type(".") }, 1f)
            val options = currentInputEditorInfo?.imeOptions ?: 0
            val action = if ((options and EditorInfo.IME_FLAG_NO_ENTER_ACTION) != 0) "↵"
                else when (options and EditorInfo.IME_MASK_ACTION) {
                    EditorInfo.IME_ACTION_SEND -> "Send"
                    EditorInfo.IME_ACTION_NEXT -> "Next"
                    EditorInfo.IME_ACTION_GO -> "Go"
                    EditorInfo.IME_ACTION_SEARCH -> "Search"
                    EditorInfo.IME_ACTION_DONE -> "Done"
                    else -> "↵"
                }
            cell(button(action, if (action == "↵") "Enter" else action, if (action == "↵") 22 else 13, mint) {
                manual { if (!sendDefaultEditorAction(true)) sendDownUpKeyEvents(KeyEvent.KEYCODE_ENTER) }
            }.apply { setTextColor(pine) }, 1.7f)
        }
    }
}
