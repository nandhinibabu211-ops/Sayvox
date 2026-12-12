package app.sayvox.mobile

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.inputmethod.InputMethodManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import okhttp3.OkHttpClient
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.Executors

/**
 * Bridge between the Flutter screens (sign-in, setup) and the Android side (microphone,
 * the Sayvox keyboard, the floating bubble). Channel "sayvox/native"; lib/native.dart is the other end.
 */
class MainActivity : FlutterActivity() {
    private val http by lazy { OkHttpClient() }
    private val session by lazy { SessionStore(applicationContext, http) }
    private val device by lazy { KeystoreDeviceStore.deviceAuth(applicationContext, http, session) }
    /** Device registration and sign-out call the server: never on the main thread. */
    private val background = Executors.newSingleThreadExecutor()

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        Problems.catchCrashes(this)
        channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "sayvox/native")
        channel?.setMethodCallHandler { call, result ->
            when (call.method) {
                "config" -> result.success(
                    mapOf(
                        "apiBaseUrl" to BuildConfig.API_BASE_URL,
                        "firebaseApiKey" to BuildConfig.FIREBASE_API_KEY,
                        "webOrigin" to BuildConfig.WEB_ORIGIN,
                        "version" to BuildConfig.VERSION_NAME,
                    ),
                )
                "saveSession" -> {
                    session.save(
                        call.argument<String>("idToken")!!,
                        call.argument<String>("refreshToken")!!,
                        (call.argument<Number>("expiresIn") ?: 3600).toLong(),
                        call.argument<String>("email") ?: "",
                    )
                    result.success(null)
                    // Register this phone right after sign-in, while the sign-in is fresh (H1).
                    val email = call.argument<String>("email")
                    background.execute { runCatching { device.ensureRegistered(email) } }
                }
                "signedInEmail" -> result.success(if (session.signedIn) session.email else null)
                "openUrl" -> {
                    val url = call.argument<String>("url") ?: ""
                    // Only the Sayvox website.
                    if (url.startsWith(BuildConfig.WEB_ORIGIN + "/")) {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    }
                    result.success(null)
                }
                "signOut" -> {
                    // Sign this phone out of the account's device list first (needs the
                    // sign-in), then forget the sign-in.
                    background.execute {
                        runCatching { device.signOut() }
                        session.clear()
                        runOnUiThread { result.success(null) }
                    }
                }
                "status" -> result.success(
                    mapOf(
                        "mic" to granted(Manifest.permission.RECORD_AUDIO),
                        "keyboardOn" to keyboardOn(),
                        "keyboardChosen" to keyboardChosen(),
                        "bubbleOn" to bubbleOn(),
                        // The bubble switches keyboards only on Android 11+.
                        "bubbleCanSwitch" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R),
                        "lastProblem" to Problems.last(this),
                    ),
                )
                "requestMic" -> {
                    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 7)
                    result.success(null)
                }
                "openKeyboardSettings" -> result.success(open(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS)))
                "openBubbleSettings" -> result.success(open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)))
                // Android 13+ greys out the switch for apps installed from a file until
                // "Allow restricted settings" is tapped on this screen.
                "openAppInfo" -> result.success(
                    open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))),
                )
                "chooseKeyboard" -> {
                    inputMethods.showInputMethodPicker()
                    result.success(null)
                }
                "setMode" -> {
                    getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                        .putString("mode", call.argument<String>("mode")).apply()
                    result.success(null)
                }
                "mode" -> result.success(
                    getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("mode", "dictation"),
                )
                // What a support message attaches, shown on the Support screen before sending.
                "supportDetails" -> result.success(
                    mapOf(
                        "appVersion" to BuildConfig.VERSION_NAME,
                        "osVersion" to "Android ${Build.VERSION.RELEASE}",
                        "device" to phoneModel(),
                        "lastProblem" to Problems.last(this),
                    ),
                )
                "sendSupport" -> {
                    val type = call.argument<String>("type") ?: "problem"
                    val body = JSONObject()
                        .put("type", type)
                        .put("message", call.argument<String>("message") ?: "")
                        .put("appVersion", BuildConfig.VERSION_NAME)
                        .put("platform", "android")
                        .put("osVersion", "Android ${Build.VERSION.RELEASE}")
                        .put("device", phoneModel())
                    val problem = Problems.last(this)
                    if (type == "problem" && call.argument<Boolean>("includeProblem") == true && problem != null) {
                        body.put("lastProblem", problem.take(300))
                    }
                    background.execute {
                        val error = try {
                            SayvoxApi(http, session, device).support(body)
                            null
                        } catch (e: SessionStore.SignedOut) {
                            "signedOut"
                        } catch (e: ApiFailure) {
                            if (e.status == 429) "rateLimited" else "failed"
                        } catch (e: IOException) {
                            "offline"
                        } catch (e: Exception) {
                            "failed"
                        }
                        runOnUiThread {
                            if (error == null) result.success(null) else result.error(error, null, null)
                        }
                    }
                }
                "introSeen" -> result.success(
                    getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("intro_seen", false),
                )
                "setIntroSeen" -> {
                    getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                        .putBoolean("intro_seen", true).apply()
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
    }

    /** Opens the first of these screens the phone has; false when none opens. */
    private fun open(vararg intents: Intent): Boolean {
        for (i in intents) {
            try {
                startActivity(i)
                return true
            } catch (e: Exception) {
                Problems.record(this, "settings: ${i.action?.substringAfterLast('.')} ${e.javaClass.simpleName}")
            }
        }
        return false
    }

    /** "vivo V2420": maker and model, as Android reports them. */
    private fun phoneModel(): String {
        val maker = Build.MANUFACTURER.orEmpty()
        val model = Build.MODEL.orEmpty()
        return (if (model.startsWith(maker, ignoreCase = true)) model else "$maker $model").trim().take(80)
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    override fun onResume() {
        super.onResume()
        inFront = this
        FloatingSayvox.instance?.showAgain()
    }

    override fun onPause() {
        if (inFront === this) inFront = null
        super.onPause()
    }

    private var channel: MethodChannel? = null

    /**
     * Switching keyboards closes Flutter's text connection, which takes the focus off the
     * "Try it here" box: the screen gives it back (lib/main.dart).
     */
    fun keyboardSwitched() {
        runOnUiThread { channel?.invokeMethod("keyboardSwitched", null) }
    }

    companion object {
        /** This screen while it is in front; null otherwise. */
        @Volatile
        var inFront: MainActivity? = null
    }

    private val inputMethods get() = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
    private val keyboardId get() = ComponentName(this, SayvoxKeyboard::class.java)

    /** Turned on in Android's keyboard settings. */
    private fun keyboardOn(): Boolean =
        inputMethods.enabledInputMethodList.any { it.component == keyboardId }

    /** The floating Sayvox bubble is turned on in Android's accessibility settings. */
    private fun bubbleOn(): Boolean {
        val on = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val bubble = ComponentName(this, FloatingSayvox::class.java)
        return on.split(':').any { ComponentName.unflattenFromString(it) == bubble }
    }

    /** The keyboard Android shows right now. */
    private fun keyboardChosen(): Boolean {
        val current = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD) ?: return false
        return ComponentName.unflattenFromString(current) == keyboardId
    }
}
