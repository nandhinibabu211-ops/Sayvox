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
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.Toast
import kotlin.math.abs

/**
 * The floating Sayvox bubble. It stays on screen over every app and can be dragged
 * anywhere. A tap switches between your usual keyboard and the Sayvox keyboard.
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

    override fun onServiceConnected() {
        super.onServiceConnected()
        Problems.catchCrashes(this)
        showBubble()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}

    override fun onInterrupt() {}

    override fun onDestroy() {
        bubble?.let { runCatching { windows.removeView(it) } }
        bubble = null
        super.onDestroy()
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
        view.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startX = params.x
                    startY = params.y
                    dragged = false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (dragged || abs(dx) > slop || abs(dy) > slop) {
                        dragged = true
                        val m = resources.displayMetrics
                        params.x = (startX + dx.toInt()).coerceIn(0, m.widthPixels - size)
                        params.y = (startY + dy.toInt()).coerceIn(0, m.heightPixels - size)
                        windows.updateViewLayout(v, params)
                    }
                }
                MotionEvent.ACTION_UP -> {
                    if (dragged) {
                        prefs.edit().putInt(KEY_X, params.x).putInt(KEY_Y, params.y).apply()
                    } else {
                        v.performClick()
                        toggleKeyboard()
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

    private companion object {
        val GLASS_TOP = Color.argb(140, 255, 255, 255)
        val GLASS_BOTTOM = Color.argb(46, 255, 255, 255)
        val GLASS_RIM = Color.argb(190, 255, 255, 255)
        val GLASS_EDGE = Color.argb(40, 0, 0, 0)
        const val KEY_X = "bubble_x"
        const val KEY_Y = "bubble_y"
        const val KEY_USUAL = "usual_keyboard"
    }
}
