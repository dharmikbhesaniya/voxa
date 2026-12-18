package io.voxa.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.Toast

/** Replacements are stored in app-private preferences. No keyboard activity is collected. */
internal fun Activity.homeSettings(): AlertDialog {
    val preferences = Prefs.preferences(this)
    val body = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(homePaper)
        setPadding(dp(20), dp(22), dp(20), dp(16))
        isFocusableInTouchMode = true
    }
    fun section(title: String, note: String) {
        body.addView(label(title, 16, homeInk, 620).apply { setPadding(0, dp(16), 0, dp(4)) })
        body.addView(label(note, 13, homeMuted).apply { setPadding(0, 0, 0, dp(10)) })
    }
    body.addView(label("Writing settings", 22, homeInk, 670))
    val formatSwitch = Switch(this).apply {
        text = "Smart formatting"
        textSize = 15f
        setTextColor(homeInk)
        minHeight = dp(54)
        isChecked = preferences.getBoolean("format", true)
        thumbTintList = ColorStateList(
            arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
            intArrayOf(homeAccent, homeMuted)
        )
    }
    body.addView(formatSwitch, MATCH_PARENT, WRAP_CONTENT)
    body.addView(label("Add one entry per line. Use the equals sign between a spoken phrase and its replacement.", 14, homeMuted))

    fun pairs(key: String, example: String) = EditText(this).apply {
        setText(preferences.getString(key, ""))
        hint = example
        setHintTextColor(homeMuted)
        setTextColor(homeInk)
        textSize = 15f
        background = panel(Color.WHITE, 12, homeLine)
        gravity = Gravity.TOP or Gravity.START
        setPadding(dp(12), dp(12), dp(12), dp(12))
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
            InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        minLines = 3
        imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        isSaveEnabled = false
        filters = arrayOf(InputFilter.LengthFilter(8000))
        body.addView(this, MATCH_PARENT, WRAP_CONTENT)
    }

    section("Dictionary", "Set the spelling of names and technical terms.")
    val dictionary = pairs("dictionary", "vox ah = Voxa\nnext js = Next.js")
    section("Snippets", "Expand a shortcut into a longer phrase.")
    val snippets = pairs("snippets", "my closing = Best regards, Dharmik")
    section("Privacy", "Your entries stay on this phone. Avoid saving passwords or private details here. Clear the entries and save to remove them.")
    val scroller = ScrollView(this).apply { addView(body, MATCH_PARENT, WRAP_CONTENT) }
    val sheet = AlertDialog.Builder(this)
        .setView(scroller)
        .setNeutralButton("Licenses", null)
        .setNegativeButton("Cancel", null)
        .setPositiveButton("Save", null)
        .show()
    var licenses: AlertDialog? = null
    sheet.setOnDismissListener { licenses?.dismiss() }
    sheet.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
        val notice = try {
            assets.open("NOTICE.txt").bufferedReader().use { it.readText() }
        } catch (_: java.io.IOException) {
            "License file unavailable. Please reinstall Voxa."
        }
        licenses = AlertDialog.Builder(this)
            .setTitle("Open source licenses")
            .setMessage(notice)
            .setPositiveButton("Done", null)
            .show()
    }

    fun validated(field: EditText): String? {
        val pairs = field.text.toString().lineSequence().filterNot { it.isBlank() }.toList()
        for (pair in pairs) {
            val left = pair.substringBefore('=').trim()
            val right = pair.substringAfter('=', "").trim()
            if (left.length !in 1..100 || right.length !in 1..500) {
                field.requestFocus()
                field.error = "Use phrase = replacement, up to 100 and 500 characters respectively."
                return null
            }
        }
        return pairs.joinToString("\n")
    }
    sheet.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
        val terms = validated(dictionary) ?: return@setOnClickListener
        val shortcuts = validated(snippets) ?: return@setOnClickListener
        preferences.edit().putBoolean("format", formatSwitch.isChecked)
            .putString("dictionary", terms)
            .putString("snippets", shortcuts)
            .apply()
        sheet.dismiss()
        Toast.makeText(this, "Writing settings saved", Toast.LENGTH_SHORT).show()
    }
    return sheet
}
