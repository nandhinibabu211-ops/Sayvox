package app.sayvox.mobile

import android.content.Context
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** App settings and the last-problem line, shared by the app screen and the keyboard. */
const val PREFS = "sayvox_prefs"

/**
 * The last thing that happened to a tap of the keyboard mic ("ok: inserted", "mic: …",
 * "crash: …"), shown on the app's home screen so a failure can be reported without a USB
 * cable. Error kinds only: never audio, text or tokens.
 */
object Problems {
    private const val KEY = "lastProblem"

    fun record(context: Context, detail: String) {
        val at = SimpleDateFormat("dd MMM HH:mm:ss", Locale.US).format(Date())
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY, "$at  ${detail.trim().take(200)}")
            .commit()
    }

    fun last(context: Context): String? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)

    @Volatile private var installed = false

    /** Records an app crash (its kind and where) before Android closes the app. */
    fun catchCrashes(context: Context) {
        if (installed) return
        installed = true
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, e ->
            val at = e.stackTrace.firstOrNull { it.className.startsWith("app.sayvox") }
            runCatching {
                record(app, "crash: ${e.javaClass.simpleName} at ${at?.fileName}:${at?.lineNumber} (${e.message ?: ""})")
            }
            previous?.uncaughtException(thread, e)
        }
    }
}
