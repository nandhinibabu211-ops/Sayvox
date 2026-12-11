package app.sayvox.mobile

import android.content.Context
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException

/**
 * The signed-in Sayvox account (same Identity Platform accounts as the web and desktop
 * apps). The Flutter screen signs in and hands the tokens over; the keyboard
 * reads them here and refreshes the ID token itself, so dictation works while the app is in
 * the background. Kept in app-private storage until Sign out, like the web app keeps its
 * sign-in in the browser. Only the sign-in is stored, never audio or text.
 */
class SessionStore(context: Context, private val http: OkHttpClient) {
    private val prefs = context.getSharedPreferences("sayvox_session", Context.MODE_PRIVATE)

    val email: String? get() = prefs.getString("email", null)
    val signedIn: Boolean get() = prefs.getString("refreshToken", null) != null

    fun save(idToken: String, refreshToken: String, expiresInSeconds: Long, email: String) {
        prefs.edit()
            .putString("idToken", idToken)
            .putString("refreshToken", refreshToken)
            .putLong("expiresAt", System.currentTimeMillis() + expiresInSeconds * 1000)
            .putString("email", email)
            .apply()
    }

    fun clear() {
        prefs.edit().clear().apply()
    }

    /** A valid ID token, refreshed when it has under five minutes left. Blocking. */
    @Synchronized
    @Throws(IOException::class)
    fun idToken(): String {
        val refresh = prefs.getString("refreshToken", null) ?: throw SignedOut()
        val token = prefs.getString("idToken", null)
        if (token != null && prefs.getLong("expiresAt", 0) - System.currentTimeMillis() > 5 * 60_000) {
            return token
        }
        val req =
            Request.Builder()
                .url("https://securetoken.googleapis.com/v1/token?key=${BuildConfig.FIREBASE_API_KEY}")
                .post(FormBody.Builder().add("grant_type", "refresh_token").add("refresh_token", refresh).build())
                .build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string() ?: ""
            if (res.code in 400..499) {
                clear()
                throw SignedOut()
            }
            if (!res.isSuccessful) throw IOException("token refresh ${res.code}")
            val j = JSONObject(body)
            save(
                j.getString("id_token"),
                j.getString("refresh_token"),
                j.optString("expires_in", "3600").toLongOrNull() ?: 3600,
                email ?: "",
            )
            return j.getString("id_token")
        }
    }

    class SignedOut : IOException("signed out")
}
