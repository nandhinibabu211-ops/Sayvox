package app.sayvox.mobile

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.Toast
import kotlin.math.abs
import kotlin.math.hypot

/**
 * The floating Sayvox bubble. It stays on screen over every app and can be dragged
 * anywhere. A tap switches between your usual keyboard and the Sayvox keyboard.
 * Drag or hold it and an X appears at the bottom; drop it there to hide it. Opening the
 * Sayvox app brings it back.
 *
 * It is an accessibility service only because Android lets nothing else switch the
 * keyboard (SoftKeyboardController, Android 11+). It reads no screen content
 * (canRetrieveWindowContent is false) and ignores every event.
 */
class FloatingSayvox : AccessibilityService() {
    private var bubble: View? = null
    private val windows get() = getSystemService(WINDOW_SERVICE) as WindowManager
    private val prefs get() = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val inputMethods get() = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
    private val sayvoxKeyboard get() = ComponentName(this, SayvoxKeyboard::class.java)

    private var closeTarget: View? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        Problems.catchCrashes(this)
        instance = this
        if (!prefs.getBoolean(KEY_HIDDEN, false)) showBubble()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}

    override fun onInterrupt() {}

    override fun onDestroy() {
        if (instance === this) instance = null
        hideCloseTarget()
        bubble?.let { runCatching { windows.removeView(it) } }
        bubble = null
        super.onDestroy()
    }

    /** Opening the Sayvox app brings back a bubble that was dropped on the X. */
    fun showAgain() {
        prefs.edit().putBoolean(KEY_HIDDEN, false).apply()
        showBubble()
    }

    private fun hideBubble() {
        prefs.edit().putBoolean(KEY_HIDDEN, true).apply()
        bubble?.let { runCatching { windows.removeView(it) } }
        bubble = null
        Toast.makeText(this, "Sayvox bubble hidden. Open the Sayvox app to bring it back.", Toast.LENGTH_LONG).show()
    }

    /** The X at the bottom of the screen, shown while you hold the bubble. */
    private fun showCloseTarget() {
        if (closeTarget != null) return
        val d = resources.displayMetrics.density
        val size = (64 * d).toInt()
        val pad = (18 * d).toInt()
        val view = FrameLayout(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(CLOSE_FILL)
                setStroke((1.5f * d).toInt(), GLASS_RIM)
            }
            addView(
                ImageView(context).apply {
                    setImageResource(R.drawable.ic_bubble_close)
                    setPadding(pad, pad, pad, pad)
                },
                FrameLayout.LayoutParams(size, size),
            )
        }
        val params = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = (56 * d).toInt()
        }
        windows.addView(view, params)
        closeTarget = view
    }

    private fun hideCloseTarget() {
        closeTarget?.let { runCatching { windows.removeView(it) } }
        closeTarget = null
    }

    /** Whether the finger (and so the bubble) is over the X. Both are screen coordinates. */
    private fun overCloseTarget(rawX: Float, rawY: Float): Boolean {
        val target = closeTarget ?: return false
        if (target.width == 0) return false
        val at = IntArray(2).also { target.getLocationOnScreen(it) }
        val cx = at[0] + target.width / 2f
        val cy = at[1] + target.height / 2f
        return hypot(rawX - cx, rawY - cy) < target.width
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun showBubble() {
        if (bubble != null) return
        val d = resources.displayMetrics.density
        val size = (56 * d).toInt()
        val pad = (15 * d).toInt()
        val view = FrameLayout(this).apply {
            contentDescription = "Sayvox: switch keyboard"
            // Glass: see-through white, brighter at the top left, with a light rim and a
            // faint dark edge so it still shows on white screens.
            background = LayerDrawable(
                arrayOf(
                    GradientDrawable().apply {
                        shape = GradientDrawable.OVAL
                        setStroke((1 * d).toInt(), GLASS_EDGE)
                    },
                    GradientDrawable(
                        GradientDrawable.Orientation.TL_BR,
                        intArrayOf(GLASS_TOP, GLASS_BOTTOM),
                    ).apply {
                        shape = GradientDrawable.OVAL
                        setStroke((1.5f * d).toInt(), GLASS_RIM)
                    },
                ),
            ).apply { setLayerInset(1, (1 * d).toInt(), (1 * d).toInt(), (1 * d).toInt(), (1 * d).toInt()) }
            addView(
                ImageView(context).apply {
                    setImageResource(R.drawable.ic_bubble_mic)
                    scaleType = ImageView.ScaleType.FIT_CENTER
                    setPadding(pad, pad, pad, pad)
                },
                FrameLayout.LayoutParams(size, size),
            )
        }
        val screen = resources.displayMetrics
        val params = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            // Never takes focus, so the text box keeps its keyboard.
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = prefs.getInt(KEY_X, screen.widthPixels - size - (12 * d).toInt())
            y = prefs.getInt(KEY_Y, screen.heightPixels / 3)
        }

        val slop = 10 * d
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var dragged = false
        var held = false
        var overX = false
        // Drag the bubble (or hold it still for a moment) and the X appears; drop it there to hide it.
        val hold = Runnable {
            held = true
            view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            showCloseTarget()
        }
        view.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startX = params.x
                    startY = params.y
                    dragged = false
                    held = false
                    overX = false
                    v.postDelayed(hold, ViewConfiguration.getLongPressTimeout().toLong())
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (dragged || abs(dx) > slop || abs(dy) > slop) {
                        if (!dragged) {
                            v.removeCallbacks(hold)
                            showCloseTarget()
                        }
                        dragged = true
                        val m = resources.displayMetrics
                        params.x = (startX + dx.toInt()).coerceIn(0, m.widthPixels - size)
                        params.y = (startY + dy.toInt()).coerceIn(0, m.heightPixels - size)
                        windows.updateViewLayout(v, params)
                        val over = overCloseTarget(e.rawX, e.rawY)
                        if (over != overX) {
                            overX = over
                            closeTarget?.animate()?.scaleX(if (over) 1.25f else 1f)
                                ?.scaleY(if (over) 1.25f else 1f)?.setDuration(120)?.start()
                            if (over) v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    v.removeCallbacks(hold)
                    hideCloseTarget()
                    when {
                        overX -> hideBubble()
                        dragged -> prefs.edit().putInt(KEY_X, params.x).putInt(KEY_Y, params.y).apply()
                        held || e.actionMasked == MotionEvent.ACTION_CANCEL -> {}
                        else -> {
                            v.performClick()
                            toggleKeyboard()
                        }
                    }
                }
            }
            true
        }
        windows.addView(view, params)
        bubble = view
    }

    /** Sayvox keyboard ↔ the keyboard you had before it. */
    private fun toggleKeyboard() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            Toast.makeText(this, "Needs Android 11 or newer", Toast.LENGTH_SHORT).show()
            return
        }
        val enabled = inputMethods.enabledInputMethodList
        val sayvox = enabled.firstOrNull { it.component == sayvoxKeyboard }
        if (sayvox == null) {
            Toast.makeText(this, "Turn on Sayvox keyboard in the Sayvox app first", Toast.LENGTH_LONG).show()
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        val current = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
        val target = if (current != null && ComponentName.unflattenFromString(current) == sayvoxKeyboard) {
            val usual = prefs.getString(KEY_USUAL, null)
            (enabled.firstOrNull { it.id == usual } ?: enabled.firstOrNull { it.component != sayvoxKeyboard })?.id
        } else {
            prefs.edit().putString(KEY_USUAL, current).apply()
            sayvox.id
        } ?: return
        if (!softKeyboardController.switchToInputMethod(target)) {
            Problems.record(this, "bubble: Android refused to switch the keyboard")
            return
        }
        MainActivity.inFront?.let { app -> bubble?.postDelayed({ app.keyboardSwitched() }, 300) }
    }

    companion object {
        /** The running service, so the Sayvox app can bring the bubble back. */
        @Volatile
        var instance: FloatingSayvox? = null

        private val GLASS_TOP = Color.argb(140, 255, 255, 255)
        private val GLASS_BOTTOM = Color.argb(46, 255, 255, 255)
        private val GLASS_RIM = Color.argb(190, 255, 255, 255)
        private val GLASS_EDGE = Color.argb(40, 0, 0, 0)
        private val CLOSE_FILL = Color.argb(150, 20, 20, 28)
        private const val KEY_X = "bubble_x"
        private const val KEY_Y = "bubble_y"
        private const val KEY_USUAL = "usual_keyboard"
        private const val KEY_HIDDEN = "bubble_hidden"
    }
}
