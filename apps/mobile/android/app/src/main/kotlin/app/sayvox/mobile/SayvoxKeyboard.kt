package app.sayvox.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * The Sayvox keyboard. It shows up whenever you type, in any app. Tap the Sayvox mic,
 * speak, tap it again: the text is typed into the box with the cursor. The microphone is
 * used only between the two taps, and stops if the keyboard closes. A key switches back
 * to your usual keyboard.
 */
class SayvoxKeyboard : InputMethodService(), Dictation.Listener {
    private lateinit var dictation: Dictation
    private lateinit var session: SessionStore
    private lateinit var status: TextView
    private lateinit var ring: GradientDrawable
    private val main = Handler(Looper.getMainLooper())
    private var working = false
    private val autoStop = Runnable { if (dictation.active && !working) dictation.stop() }

    override fun onCreate() {
        super.onCreate()
        Problems.catchCrashes(this)
        val http = OkHttpClient.Builder()
            .readTimeout(60, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .build()
        session = SessionStore(this, http)
        // A Keystore problem must not take the keyboard down with it.
        val device = try {
            KeystoreDeviceStore.deviceAuth(this, http, session)
        } catch (e: Exception) {
            Problems.record(this, "device store: ${e.javaClass.simpleName}")
            null
        }
        dictation = Dictation(http, SayvoxApi(http, session, device), this)
        // Device-bound auth (H1): register this install (or pick up its first secret) and
        // rotate an old secret, off the main thread. Never blocks dictation.
        if (device != null && session.signedIn) {
            Thread {
                runCatching {
                    device.ensureRegistered(session.email)
                    device.rotateIfDue()
                }
            }.start()
        }
    }

    override fun onDestroy() {
        main.removeCallbacks(autoStop)
        dictation.cancel()
        super.onDestroy()
    }

    override fun onCreateInputView(): View {
        val d = resources.displayMetrics.density
        fun dp(v: Int) = (v * d).toInt()

        status = TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 15f
            setTextColor(TEXT)
            setPadding(dp(16), dp(10), dp(16), dp(4))
        }

        ring = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.WHITE)
            setStroke(dp(4), IDLE)
        }
        val mic = FrameLayout(this).apply {
            background = ring
            elevation = 4 * d
            contentDescription = "Sayvox: tap to speak"
            setPadding(dp(8), dp(8), dp(8), dp(8))
            addView(ImageView(context).apply { setImageResource(R.drawable.sayvox_logo) })
            setOnClickListener { onMic() }
        }
        val micRow = FrameLayout(this).apply {
            addView(mic, FrameLayout.LayoutParams(dp(84), dp(84), Gravity.CENTER))
            setPadding(0, dp(6), 0, dp(10))
        }

        val keys = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(6), 0, dp(6), dp(8))
            addView(key("⌨", "Switch keyboard", 1f) { switchKeyboard() }.apply {
                setOnLongClickListener { picker(); true }
            })
            addView(key("space", "Space", 3f) { type(" ") })
            addView(repeatingKey("⌫", "Delete", 1f) { delete() })
            addView(key("⏎", "Enter", 1f) { enter() })
        }

        showIdle()
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BACKGROUND)
            addView(status)
            addView(micRow)
            addView(keys)
        }
    }

    /**
     * Show whenever a text box asks, also right after the floating bubble switches to this
     * keyboard. (By default Android skips that show when a hardware keyboard is attached.)
     */
    override fun onShowInputRequested(flags: Int, configChange: Boolean): Boolean = true

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        if (!dictation.active && !working) showIdle()
    }

    /** Keyboard closed or moved to another box: stop listening and throw the audio away. */
    override fun onFinishInputView(finishingInput: Boolean) {
        if (dictation.active && !working) {
            main.removeCallbacks(autoStop)
            dictation.cancel()
            setRing(IDLE)
        }
        super.onFinishInputView(finishingInput)
    }

    private fun onMic() {
        if (working) return
        if (dictation.active) {
            dictation.stop()
            return
        }
        if (!session.signedIn) {
            showProblem("Open the Sayvox app and sign in first.", "tap: not signed in")
            openApp()
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            showProblem("Open the Sayvox app and allow the microphone.", "tap: microphone permission off")
            openApp()
            return
        }
        val mode = getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("mode", "dictation") ?: "dictation"
        val app = currentInputEditorInfo?.packageName
        dictation.start(mode, if (app != null) "android:$app" else "android:unknown")
        main.postDelayed(autoStop, MAX_LISTEN_MS)
    }

    override fun onListening() {
        main.post {
            setRing(LISTENING)
            status.text = "Listening… tap the mic when you're done."
        }
    }

    override fun onWorking() {
        working = true
        main.removeCallbacks(autoStop)
        main.post {
            setRing(WORKING)
            status.text = "Turning your speech into text…"
        }
    }

    override fun onResult(text: String, mode: String) {
        main.post {
            working = false
            setRing(IDLE)
            val ic = currentInputConnection
            if (ic != null && ic.commitText(spaced(text), 1)) {
                Problems.record(this, "ok: typed")
                status.text = "Done. Tap the mic to say more."
            } else {
                copy(text)
                Problems.record(this, "ok: copied to clipboard")
                status.text = "Copied. Long-press the text box and tap Paste."
            }
        }
    }

    override fun onError(message: String, detail: String) {
        Problems.record(this, detail)
        main.post {
            working = false
            main.removeCallbacks(autoStop)
            setRing(IDLE)
            status.text = message
        }
    }

    private fun showIdle() {
        if (!::status.isInitialized) return
        setRing(IDLE)
        status.text = when {
            !session.signedIn -> "Open the Sayvox app and sign in first."
            else -> "Tap the mic and speak."
        }
    }

    private fun showProblem(message: String, detail: String) {
        Problems.record(this, detail)
        status.text = message
    }

    /** A space before the text when it would otherwise stick to the previous word. */
    private fun spaced(text: String): String {
        val before = currentInputConnection?.getTextBeforeCursor(1, 0)
        return if (!before.isNullOrEmpty() && !before[0].isWhitespace() && !text.first().isWhitespace()) " $text" else text
    }

    private fun type(s: String) {
        currentInputConnection?.commitText(s, 1)
    }

    private fun delete() {
        val ic = currentInputConnection ?: return
        val selected = ic.getSelectedText(0)
        if (!selected.isNullOrEmpty()) ic.commitText("", 1) else sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL)
    }

    private fun enter() {
        val info = currentInputEditorInfo
        val action = (info?.imeOptions ?: 0) and EditorInfo.IME_MASK_ACTION
        val noAction = (info?.imeOptions ?: 0) and EditorInfo.IME_FLAG_NO_ENTER_ACTION != 0
        if (!noAction && action != EditorInfo.IME_ACTION_NONE && action != EditorInfo.IME_ACTION_UNSPECIFIED) {
            currentInputConnection?.performEditorAction(action)
        } else {
            sendDownUpKeyEvents(KeyEvent.KEYCODE_ENTER)
        }
    }

    private fun switchKeyboard() {
        val switched = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) switchToPreviousInputMethod() else false
        if (!switched) picker()
    }

    private fun picker() {
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).showInputMethodPicker()
    }

    private fun openApp() {
        startActivity(
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    private fun copy(text: String) {
        val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("Sayvox", text))
    }

    private fun setRing(color: Int) {
        if (::ring.isInitialized) ring.setStroke((4 * resources.displayMetrics.density).toInt(), color)
    }

    private fun key(label: String, description: String, weight: Float, onTap: () -> Unit): TextView {
        val d = resources.displayMetrics.density
        return TextView(this).apply {
            text = label
            contentDescription = description
            gravity = Gravity.CENTER
            textSize = if (label.length > 1) 15f else 20f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(TEXT)
            background = GradientDrawable().apply {
                cornerRadius = 8 * d
                setColor(KEY)
            }
            layoutParams = LinearLayout.LayoutParams(0, (48 * d).toInt(), weight).apply {
                val m = (3 * d).toInt()
                setMargins(m, m, m, m)
            }
            setOnClickListener { onTap() }
        }
    }

    /** Repeats while held, like a normal keyboard's delete key. */
    @SuppressLint("ClickableViewAccessibility")
    private fun repeatingKey(label: String, description: String, weight: Float, onTap: () -> Unit): TextView {
        val repeat = object : Runnable {
            override fun run() {
                onTap()
                main.postDelayed(this, 60)
            }
        }
        return key(label, description, weight, onTap).apply {
            setOnClickListener(null)
            setOnTouchListener { v, e ->
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        v.isPressed = true
                        onTap()
                        main.postDelayed(repeat, 400)
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        v.isPressed = false
                        main.removeCallbacks(repeat)
                        if (e.actionMasked == MotionEvent.ACTION_UP) v.performClick()
                    }
                }
                true
            }
        }
    }

    companion object {
        private const val MAX_LISTEN_MS = 120_000L
        private val IDLE = Color.parseColor("#6D4AFF")
        private val LISTENING = Color.parseColor("#E5484D")
        private val WORKING = Color.parseColor("#F5A524")
        private val BACKGROUND = Color.parseColor("#F3F1FA")
        private val KEY = Color.WHITE
        private val TEXT = Color.parseColor("#1C1B1F")
    }
}
