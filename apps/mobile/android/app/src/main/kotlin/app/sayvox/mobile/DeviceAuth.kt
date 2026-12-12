package app.sayvox.mobile

import org.json.JSONObject
import java.io.IOException
import java.util.UUID

/**
 * Device-bound auth on the phone (H1 Phase 2): the same contract as the desktop and web apps
 * (packages/client/src/deviceAuth.ts). The install registers once (`POST /v1/devices`), keeps
 * the device id and the one-time secret encrypted with an Android Keystore key
 * (KeystoreDeviceStore), and sends `x-device-id` + `x-device-secret` + `x-client-platform`
 * on every API call. The server decides what to do with them (DEVICE_AUTH_MODE off /
 * monitor / enforce); the app never decides enforcement. Pure Kotlin: no Android types, so
 * it is unit-tested on the JVM.
 */

/** What this install keeps. `secret` is absent while the server has device auth off. */
data class DeviceCredential(
    val installId: String,
    val id: String,
    val secret: String? = null,
    /** When the secret was received (epoch ms), for rotation. */
    val issuedAt: Long? = null,
    /** Account (email, lower case) it was registered for: another account starts over. */
    val account: String? = null,
) {
    fun toJson(): String =
        JSONObject()
            .put("installId", installId)
            .put("id", id)
            .apply {
                if (secret != null) put("secret", secret)
                if (issuedAt != null) put("issuedAt", issuedAt)
                if (account != null) put("account", account)
            }
            .toString()

    /** Never print the secret (logs, crash reports). */
    override fun toString(): String = "DeviceCredential(id=$id, secret=${if (secret != null) "<set>" else "none"})"

    companion object {
        /** A stored credential, or null for anything malformed (treated as not registered). */
        fun parse(raw: String?): DeviceCredential? {
            if (raw.isNullOrEmpty()) return null
            return try {
                val j = JSONObject(raw)
                val installId = j.opt("installId") as? String ?: return null
                val id = j.opt("id") as? String ?: return null
                val secret = j.opt("secret")
                if (secret != null && secret !is String) return null
                DeviceCredential(
                    installId,
                    id,
                    secret,
                    (j.opt("issuedAt") as? Number)?.toLong(),
                    j.opt("account") as? String,
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}

/** OS-protected storage for the credential. */
interface DeviceStore {
    fun load(): DeviceCredential?
    fun save(credential: DeviceCredential)
    fun clear()
}

data class DeviceInfo(
    val name: String,
    val model: String? = null,
    val osVersion: String? = null,
    val appVersion: String? = null,
)

/** One HTTP exchange: the status, the `x-sayvox-auth` header and the body. */
class DeviceReply(val status: Int, val authHeader: String?, val body: String) {
    val ok: Boolean get() = status in 200..299
    val reason: String? get() = DeviceAuth.reasonOf(status, authHeader)
}

/**
 * Sends one request with the user's bearer token, `x-client-version` and
 * `x-client-platform: android`, but no device headers and no retry logic.
 */
fun interface DeviceTransport {
    @Throws(IOException::class)
    fun send(method: String, path: String, body: JSONObject?, headers: Map<String, String>): DeviceReply
}

class DeviceAuth(
    private val store: DeviceStore,
    private val transport: DeviceTransport,
    private val info: () -> DeviceInfo,
    private val now: () -> Long = System::currentTimeMillis,
    private val rotateAfterMs: Long = THIRTY_DAYS,
    private val newInstallId: () -> String = { UUID.randomUUID().toString() },
) {
    enum class Register { REGISTERED, CURRENT, REAUTH, REVOKED, FAILED }

    enum class Recovery { RETRY, SIGNOUT }

    private fun stored(): DeviceCredential? = try {
        store.load()
    } catch (_: Exception) {
        null
    }

    /** Device headers for an API call; empty before registration. Read fresh every time. */
    fun headers(): Map<String, String> {
        val c = stored() ?: return emptyMap()
        return headersOf(c)
    }

    /**
     * Register this install if it isn't, or ask for a secret if it has none yet (the server
     * issues one only while device auth is on, and only after a fresh sign-in). Call right
     * after sign-in and when the Sayvox keyboard starts. Blocking: not on the main thread.
     */
    fun ensureRegistered(account: String? = null): Register { return synchronized(LOCK) {
        var current = stored()
        val who = account?.trim()?.lowercase()?.ifEmpty { null }
        if (current != null && who != null && current.account != null && current.account != who) {
            // Registered for someone else on this phone: start a new install for this account.
            store.clear()
            current = null
        }
        if (current?.secret != null) return Register.CURRENT
        register(current, who ?: current?.account)
    } }

    private fun register(current: DeviceCredential?, account: String? = current?.account): Register {
        val installId = current?.installId ?: newInstallId()
        val i = info()
        val body = JSONObject()
            .put("installId", installId)
            .put("platform", PLATFORM)
            .put("name", i.name)
        if (i.model != null) body.put("model", i.model)
        if (i.osVersion != null) body.put("osVersion", i.osVersion)
        if (i.appVersion != null) body.put("appVersion", i.appVersion)
        val res = try {
            transport.send("POST", "/v1/devices", body, emptyMap())
        } catch (_: IOException) {
            return Register.FAILED
        }
        if (res.ok) {
            val j = try {
                JSONObject(res.body)
            } catch (_: Exception) {
                return Register.FAILED
            }
            val id = j.opt("id") as? String ?: return Register.FAILED
            val secret = (j.opt("deviceSecret") as? String)?.takeIf { SECRET.matches(it) }
            if (j.has("deviceSecret") && secret == null) return Register.FAILED
            if (secret == null && current?.id == id && current.secret == null) return Register.CURRENT
            store.save(
                DeviceCredential(
                    installId,
                    id,
                    secret,
                    if (secret != null) now() else null,
                    account,
                ),
            )
            return Register.REGISTERED
        }
        if (res.reason == "reauth-required") return Register.REAUTH
        if (res.status == 403 || res.reason == "device-revoked") {
            store.clear()
            return Register.REVOKED
        }
        return Register.FAILED
    }

    /**
     * After a 401 carrying a device reason. Revoked, unknown or a secret the server no longer
     * accepts: the credential is dropped and the user signs in again (a new install). When
     * the server only wants a (first) secret, registering again may repair it.
     */
    fun recover(reason: String, usedSecret: String?): Recovery { return synchronized(LOCK) {
        when (reason) {
            "device-revoked", "device-unknown" -> {
                store.clear()
                Recovery.SIGNOUT
            }
            "device-secret-invalid" -> {
                val s = stored()?.secret
                if (s != null && s != usedSecret) {
                    Recovery.RETRY // rotated by the other component meanwhile
                } else {
                    store.clear()
                    Recovery.SIGNOUT
                }
            }
            "device-required", "device-secret-required" -> {
                val c = stored()
                if (c?.secret != null && c.secret != usedSecret) return Recovery.RETRY
                val r = register(c)
                if (r == Register.REGISTERED && stored()?.secret != null) return Recovery.RETRY
                // The server keeps a secret for this install that we don't have: forget it.
                if (r == Register.CURRENT || r == Register.REGISTERED) store.clear()
                Recovery.SIGNOUT
            }
            else -> Recovery.SIGNOUT // reauth-required: keep the install, sign in again
        }
    } }

    /** Replace the secret when it is old. Needs the current one; failures are left for later. */
    fun rotateIfDue(): Boolean { return synchronized(LOCK) {
        val c = stored() ?: return false
        val secret = c.secret ?: return false
        if (now() - (c.issuedAt ?: 0) < rotateAfterMs) return false
        val res = try {
            transport.send("POST", "/v1/devices/${c.id}/secret", null, headersOf(c))
        } catch (_: IOException) {
            return false
        }
        if (!res.ok) return false
        val next = try {
            JSONObject(res.body).optString("deviceSecret")
        } catch (_: Exception) {
            return false
        }
        if (!SECRET.matches(next) || next == secret) return false
        store.save(c.copy(secret = next, issuedAt = now()))
        true
    } }

    /** Forget this install without telling the server (e.g. the account was deleted). */
    fun forget() = synchronized(LOCK) { store.clear() }

    /**
     * Sign-out: revoke this device on the server (best effort, so it leaves the device list and
     * its secret can never be used again), then forget it here. Call before clearing the
     * user's tokens: the server call needs them. Blocking.
     */
    fun signOut() = synchronized(LOCK) {
        val c = stored()
        if (c != null) {
            try {
                transport.send("DELETE", "/v1/devices/${c.id}", null, headersOf(c))
            } catch (_: IOException) {
                // Offline: the device stays in the list until removed from another device.
            }
        }
        store.clear()
    }

    companion object {
        const val PLATFORM = "android"
        const val AUTH_REASON_HEADER = "x-sayvox-auth"
        const val THIRTY_DAYS = 30L * 24 * 60 * 60 * 1000

        /** One lock for the whole process: the activity and the keyboard share the store. */
        private val LOCK = Any()
        private val SECRET = Regex("^[A-Za-z0-9_-]{43}$")
        private val REASONS = setOf(
            "device-revoked",
            "device-unknown",
            "device-required",
            "device-secret-required",
            "device-secret-invalid",
            "reauth-required",
        )

        /** The device reason of a 401, if the server gave one (else a plain token problem). */
        fun reasonOf(status: Int, header: String?): String? =
            header?.trim()?.takeIf { status == 401 && it in REASONS }

        private fun headersOf(c: DeviceCredential): Map<String, String> =
            if (c.secret != null) mapOf("x-device-id" to c.id, "x-device-secret" to c.secret)
            else mapOf("x-device-id" to c.id)

        private val MODEL = Regex("^[A-Za-z0-9 ._()-]{1,64}$")
        private val OS = Regex("^[0-9][0-9.]{0,15}$")
        private val VERSION = Regex("^[0-9A-Za-z.+-]{1,32}$")

        /** What the device list shows, kept to what the server accepts. */
        fun deviceInfo(manufacturer: String?, model: String?, release: String?, appVersion: String?): DeviceInfo {
            val m = model?.trim().orEmpty()
            val maker = manufacturer?.trim().orEmpty().replaceFirstChar { it.uppercase() }
            val raw = if (maker.isNotEmpty() && !m.startsWith(maker, ignoreCase = true)) "$maker $m" else m
            val name = raw.filter { it.code in 0x20..0x7e || it.code > 0x9f }.trim().take(64).ifEmpty { "Android phone" }
            return DeviceInfo(
                name = name,
                model = m.takeIf { MODEL.matches(it) },
                osVersion = release?.trim()?.takeIf { OS.matches(it) },
                appVersion = appVersion?.takeIf { VERSION.matches(it) },
            )
        }
    }
}
