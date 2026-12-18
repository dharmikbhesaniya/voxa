package io.voxa.mobile

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.Chronometer
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private val input by lazy { getSystemService(InputMethodManager::class.java)!! }
    private lateinit var recorder: Dictation
    private lateinit var editor: EditText
    private lateinit var language: TextView
    private lateinit var shortcut: TextView
    private lateinit var micTouch: MicTouch
    private lateinit var voice: HomeVoice
    private lateinit var state: TextView
    private lateinit var cancel: TextView
    private lateinit var timer: Chronometer
    private lateinit var setup: LinearLayout
    private lateinit var options: TextView
    private lateinit var erase: TextView
    private var lastSetup = ""
    private var settingsSheet: AlertDialog? = null
    private var originalSelection: IntRange = 0..0
    private val preferenceChanged = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "micShortcut" || key == "language") refreshChoices()
    }

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setRecentsScreenshotEnabled(false)
        window.setDecorFitsSystemWindows(false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        val lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
            WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(lightBars, lightBars)

        val page = column().apply { isMotionEventSplittingEnabled = false }
        val scroll = ScrollView(this).apply {
            isMotionEventSplittingEnabled = false
            setBackgroundColor(homePaper)
            clipToPadding = false
            addView(page, MATCH_PARENT, WRAP_CONTENT)
            setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or
                    WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                val margin = dp(maxOf(18, (resources.configuration.screenWidthDp - 580) / 2))
                view.setPadding(bars.left + margin, bars.top + dp(10),
                    bars.right + margin, bars.bottom + dp(24))
                insets
            }
        }
        page.isFocusableInTouchMode = true
        page.requestFocus()
        page.addView(row().apply {
            addView(HomeMark(this@MainActivity), dp(37), dp(37))
            addView(label("Voxa", 27, homeInk, 720).apply { setPadding(dp(11), 0, 0, 0) }, flex())
            options = action("Settings") { showPreferences() }
            addView(options)
        })
        page.addView(studio(), block(14))
        setup = column().apply {
            background = panel(Color.WHITE, 20, homeLine)
            setPadding(dp(16), dp(8), dp(10), dp(8))
        }
        page.addView(setup, block(14))
        page.addView(scratchpad(), block(14))
        page.addView(label("Whisper Base runs on this device. Speak for up to 60 seconds at a time.", 13, homeMuted)
            .apply { gravity = Gravity.CENTER }, block(17))
        recorder = Dictation(this, ::status, ::insert)
        status("Ready")
        setContentView(scroll)
    }

    private fun row() = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun flex() = LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f)
    private fun block(top: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
        topMargin = dp(top)
    }

    private fun action(title: String, onClick: () -> Unit) =
        label(title, 14, homeAccent, 600).apply {
            gravity = Gravity.CENTER
            minHeight = dp(48)
            setPadding(dp(12), dp(5), dp(12), dp(5))
            background = touch(Color.TRANSPARENT)
            setOnClickListener { onClick() }
            isFocusable = true
        }

    private fun studio() = column().apply {
        isMotionEventSplittingEnabled = false
        background = panel(Color.rgb(14, 62, 57), 26)
        setPadding(dp(16), dp(12), dp(16), dp(18))
        addView(row().apply {
            timer = Chronometer(this@MainActivity).apply {
                setTextColor(homeMint)
                textSize = 14f
                format = "%s / 01:00"
                visibility = View.GONE
            }
            addView(label("ON DEVICE", 11, homeMint, 620).apply { letterSpacing = 0.13f }, flex())
            addView(timer, flex())
            language = action("") {
                val names = Prefs.languageNames
                choose("Dictation language", names, names.indexOf(Prefs.language(this@MainActivity))) {
                    Prefs.setLanguage(this@MainActivity, names[it])
                }
            }.apply {
                setTextColor(Color.WHITE)
                background = touch(0x1bffffff, 18)
            }
            addView(language)
        })
        voice = HomeVoice(this@MainActivity).apply { isFocusable = true }
        micTouch = MicTouch(voice, { recorder.listening }, ::begin, { recorder.stop() }, { recorder.cancel() })
        addView(voice, MATCH_PARENT, dp(110))
        state = label("", 17, Color.WHITE, 600).apply {
            gravity = Gravity.CENTER
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        addView(state, block(4))
        shortcut = action("") {
            val modes = MicShortcut.entries
            choose("Mic shortcut", modes.map { it.title }, Prefs.shortcut(this@MainActivity).ordinal) {
                Prefs.setShortcut(this@MainActivity, modes[it])
            }
        }.apply {
            setTextColor(homeMint)
            background = touch(0x1bffffff, 18)
        }
        addView(shortcut, block(10))
        cancel = action("Cancel") { recorder.cancel() }.apply { setTextColor(homeMint) }
        addView(cancel, block(10))
    }

    private fun choose(title: String, choices: List<String>, selected: Int, save: (Int) -> Unit) {
        settingsSheet = AlertDialog.Builder(this)
            .setTitle(title)
            .setSingleChoiceItems(choices.toTypedArray(), selected) { dialog, index ->
                save(index)
                dialog.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun begin() {
        if (recorder.busy) return
        if (!allowed()) {
            requestMic()
            return
        }
        val start = editor.selectionStart
        val end = editor.selectionEnd
        originalSelection = if (start < 0 || end < 0) editor.length()..editor.length()
            else minOf(start, end)..maxOf(start, end)
        editor.clearFocus()
        input.hideSoftInputFromWindow(editor.windowToken, 0)
        recorder.start()
    }

    private fun scratchpad() = column().apply {
        setPadding(dp(16), dp(5), dp(12), dp(12))
        background = panel(Color.WHITE, 20, homeLine)
        addView(row().apply {
            addView(label("Transcript", 17, homeInk, 630), flex())
            erase = action("Clear") {
                if (editor.length() != 0) {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("Clear transcript?")
                        .setMessage("This text will be removed from Voxa.")
                        .setNegativeButton("Cancel", null)
                        .setPositiveButton("Clear") { _, _ -> editor.text.clear() }
                        .show()
                }
            }
            addView(erase)
        })
        editor = EditText(this@MainActivity).apply {
            background = null
            setTextColor(homeInk)
            setHintTextColor(homeMuted)
            textSize = 16f
            setLineSpacing(0f, 1.14f)
            gravity = Gravity.START or Gravity.TOP
            setPadding(0, dp(5), dp(4), dp(10))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            minLines = 4
            hint = "Tap here to try the keyboard, or use the microphone above."
            isSaveEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            (lastNonConfigurationInstance as? String)?.let {
                setText(it)
                setSelection(it.length)
            }
        }
        addView(editor, MATCH_PARENT, WRAP_CONTENT)
    }

    override fun onRetainNonConfigurationInstance(): Any = editor.text.toString()

    private fun insert(text: String) {
        if (text.isBlank()) return
        val buffer = editor.text
        val from = originalSelection.first.coerceIn(0, buffer.length)
        val to = originalSelection.last.coerceIn(from, buffer.length)
        val space = if (from > 0 && !buffer[from - 1].isWhitespace() &&
            text.first().isLetterOrDigit()) " " else ""
        val addition = space + text
        buffer.replace(from, to, addition)
        editor.setSelection(from + addition.length)
    }

    private fun status(message: String) {
        val idle = !recorder.busy && !recorder.listening
        if (!recorder.listening) micTouch.reset()
        voice.display(recorder.listening, recorder.busy)
        if (recorder.listening && timer.visibility != View.VISIBLE) {
            timer.base = SystemClock.elapsedRealtime()
            timer.visibility = View.VISIBLE
            timer.start()
        } else if (!recorder.listening) {
            timer.stop()
            timer.visibility = View.GONE
        }
        cancel.visibility = if (idle) View.GONE else View.VISIBLE
        shortcut.visibility = if (idle) View.VISIBLE else View.GONE
        language.visibility = if (idle) View.VISIBLE else View.GONE
        editor.isEnabled = idle
        options.isEnabled = idle
        erase.isEnabled = idle
        setup.visibility = if (idle) View.VISIBLE else View.GONE
        state.text = when (message) {
            "Ready" -> Prefs.shortcut(this).hint
            "Listening…" -> when (Prefs.shortcut(this)) {
                MicShortcut.HOLD -> if (voice.isPressed) "Listening · Release to finish" else "Listening · Tap to finish"
                MicShortcut.TAP -> "Listening · Tap to finish"
                MicShortcut.BOTH -> "Listening…"
            }
            else -> message
        }
    }

    private fun allowed() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) ==
        PackageManager.PERMISSION_GRANTED

    private fun requestMic() {
        val asked = Prefs.preferences(this).getBoolean("micAsked", false)
        if (asked && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) {
            AlertDialog.Builder(this)
                .setTitle("Microphone access")
                .setMessage("In Voxa’s app settings, open Permissions and allow Microphone while using the app.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("App settings") { _, _ ->
                    launch(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", packageName, null)))
                }.show()
        } else {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 41)
        }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code != 41) return
        Prefs.preferences(this).edit().putBoolean("micAsked", !allowed()).apply()
        updateSetup()
        if (allowed()) status("Ready")
        else Toast.makeText(this, "You can still type without microphone access.", Toast.LENGTH_LONG).show()
    }

    private fun refreshChoices() {
        val selected = Prefs.language(this)
        language.text = "$selected  ▾"
        language.contentDescription = "Dictation language, $selected"
        val mode = Prefs.shortcut(this)
        shortcut.text = "Shortcut  ·  ${mode.title}  ▾"
        shortcut.contentDescription = "Mic shortcut, ${mode.title}. Change shortcut"
        if (!recorder.busy) status("Ready")
    }

    private fun updateSetup() {
        val mic = allowed()
        val ids = input.enabledInputMethodList.filter { it.packageName == packageName }.map { it.id }
        val enabled = ids.isNotEmpty()
        val selected = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD) in ids
        val snapshot = "$mic/$enabled/$selected"
        if (lastSetup == snapshot) return
        lastSetup = snapshot
        setup.removeAllViews()
        if (mic && selected) {
            setup.addView(row().apply {
                addView(label("Voxa keyboard active", 15, homePine, 570), flex())
                addView(action("Switch") { input.showInputMethodPicker() })
            })
            return
        }
        setup.addView(row().apply {
            addView(label("Set up Voxa", 18, homeInk, 640), flex())
            addView(label(listOf(mic, enabled, selected).count { it }.toString() + " of 3", 13,
                homeMuted, 500).apply { setPadding(dp(10), dp(9), dp(10), dp(9)) })
        })
        fun step(number: Int, title: String, done: Boolean, button: String, click: () -> Unit) {
            setup.addView(row().apply {
                addView(label(if (done) "✓" else number.toString(), 13, homeAccent, 600).apply {
                    background = panel(homeSoft, 14)
                    gravity = Gravity.CENTER
                }, dp(26), dp(26))
                addView(label(title, 14, homeInk, 500).apply {
                    setPadding(dp(10), dp(7), dp(4), dp(7))
                }, flex())
                addView(if (done) label("Done", 13, homeMuted).apply {
                    minHeight = dp(48)
                    setPadding(dp(12), 0, dp(12), 0)
                } else action(button, click))
            })
        }
        step(1, "Microphone access", mic, "Allow", ::requestMic)
        step(2, "Voxa keyboard", enabled, "Enable") {
            AlertDialog.Builder(this)
                .setTitle("Enable Voxa keyboard")
                .setMessage("Android shows a warning for every new keyboard because keyboards handle what you type. Voxa processes speech locally and keeps no keystroke history. Turn on Voxa, then return here to select it.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Keyboard settings") { _, _ ->
                    launch(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                }.show()
        }
        step(3, "Choose keyboard", selected, "Switch") {
            if (enabled) input.showInputMethodPicker()
            else Toast.makeText(this, "Enable Voxa in keyboard settings first.", Toast.LENGTH_LONG).show()
        }
    }

    private fun launch(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: android.content.ActivityNotFoundException) {
            Toast.makeText(this, "Open your phone’s Settings to change this.", Toast.LENGTH_LONG).show()
        }
    }

    private fun showPreferences() {
        settingsSheet = homeSettings()
    }

    override fun onStart() {
        super.onStart()
        Prefs.preferences(this).registerOnSharedPreferenceChangeListener(preferenceChanged)
        refreshChoices()
    }

    override fun onStop() {
        Prefs.preferences(this).unregisterOnSharedPreferenceChangeListener(preferenceChanged)
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        updateSetup()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && ::setup.isInitialized) {
            updateSetup()
        }
    }

    override fun onPause() {
        micTouch.reset()
        if (recorder.busy || recorder.listening) recorder.cancel()
        super.onPause()
    }

    override fun onDestroy() {
        timer.stop()
        settingsSheet?.dismiss()
        recorder.close()
        super.onDestroy()
    }
}
