package app.sayvox.mobile

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** The same contract as packages/client/src/deviceAuth.test.ts. */
class DeviceAuthTest {
    private val secretA = "A".repeat(43)
    private val secretB = "B".repeat(43)
    private val install = "11111111-2222-4333-8444-555555555555"
    private val deviceId = "6f1c1f9a-5a4f-4d0e-9a51-2b1d7f0e3c11"

    private class MemoryStore(var value: DeviceCredential? = null) : DeviceStore {
        override fun load() = value
        override fun save(credential: DeviceCredential) {
            value = credential
        }
        override fun clear() {
            value = null
        }
    }

    private data class Call(val method: String, val path: String, val body: JSONObject?, val headers: Map<String, String>)

    private inner class Fake(vararg replies: DeviceReply) : DeviceTransport {
        val calls = mutableListOf<Call>()
        private val queue = ArrayDeque(replies.toList())
        override fun send(method: String, path: String, body: JSONObject?, headers: Map<String, String>): DeviceReply {
            calls += Call(method, path, body, headers)
            return queue.removeFirstOrNull() ?: throw IOException("offline")
        }
    }

    private fun device(secret: String? = null) = DeviceReply(
        201,
        null,
        JSONObject().put("id", deviceId).put("platform", "android").apply {
            if (secret != null) put("deviceSecret", secret)
        }.toString(),
    )

    private fun auth401(reason: String) = DeviceReply(401, reason, """{"error":{"code":"UNAUTHENTICATED"}}""")

    private fun setup(store: MemoryStore, vararg replies: DeviceReply, now: Long = 1_000): Pair<DeviceAuth, Fake> {
        val t = Fake(*replies)
        val info = DeviceAuth.deviceInfo("Google", "Pixel 9", "16", "0.1.0")
        return DeviceAuth(store, t, { info }, now = { now }, newInstallId = { install }) to t
    }

    @Test
    fun `registers once and keeps the secret, then sends it`() {
        val store = MemoryStore()
        val (auth, t) = setup(store, device(secretA))
        assertEquals(DeviceAuth.Register.REGISTERED, auth.ensureRegistered("Me@Example.com"))
        val body = t.calls[0].body!!
        assertEquals("POST /v1/devices", "${t.calls[0].method} ${t.calls[0].path}")
        assertEquals(install, body.getString("installId"))
        assertEquals("android", body.getString("platform"))
        assertEquals("Google Pixel 9", body.getString("name"))
        assertEquals("16", body.getString("osVersion"))
        assertTrue(t.calls[0].headers.isEmpty())
        assertEquals(DeviceCredential(install, deviceId, secretA, 1_000, "me@example.com"), store.value)
        assertEquals(mapOf("x-device-id" to deviceId, "x-device-secret" to secretA), auth.headers())
        assertEquals(DeviceAuth.Register.CURRENT, auth.ensureRegistered("me@example.com"))
        assertEquals(1, t.calls.size)
    }

    @Test
    fun `without a secret from the server, only the device id is sent`() {
        val store = MemoryStore()
        val (auth, _) = setup(store, device(null), device(null))
        assertEquals(DeviceAuth.Register.REGISTERED, auth.ensureRegistered())
        assertEquals(mapOf("x-device-id" to deviceId), auth.headers())
        // Asked again (device auth still off): nothing new.
        assertEquals(DeviceAuth.Register.CURRENT, auth.ensureRegistered())
    }

    @Test
    fun `reauth, revoked and offline registrations`() {
        assertEquals(DeviceAuth.Register.REAUTH, setup(MemoryStore(), auth401("reauth-required")).first.ensureRegistered())
        val revoked = MemoryStore(DeviceCredential(install, deviceId))
        assertEquals(
            DeviceAuth.Register.REVOKED,
            setup(revoked, DeviceReply(403, null, "{}")).first.ensureRegistered(),
        )
        assertNull(revoked.value)
        assertEquals(DeviceAuth.Register.FAILED, setup(MemoryStore()).first.ensureRegistered())
        // A malformed secret is never stored.
        val bad = MemoryStore()
        assertEquals(DeviceAuth.Register.FAILED, setup(bad, device("short")).first.ensureRegistered())
        assertNull(bad.value)
    }

    @Test
    fun `another account starts a new install`() {
        val store = MemoryStore(DeviceCredential("other-install", "other-id", secretB, 1, "someone@example.com"))
        val (auth, t) = setup(store, device(secretA))
        assertEquals(DeviceAuth.Register.REGISTERED, auth.ensureRegistered("me@example.com"))
        assertEquals(install, t.calls.single().body!!.getString("installId"))
        assertEquals("me@example.com", store.value!!.account)
    }

    @Test
    fun `recovery follows the server's reason`() {
        val signedIn = { DeviceCredential(install, deviceId, secretA, 1) }

        var store = MemoryStore(signedIn())
        assertEquals(DeviceAuth.Recovery.SIGNOUT, setup(store).first.recover("device-revoked", secretA))
        assertNull(store.value)

        store = MemoryStore(signedIn())
        assertEquals(DeviceAuth.Recovery.SIGNOUT, setup(store).first.recover("device-unknown", secretA))
        assertNull(store.value)

        // Rotated meanwhile by the other component: retry with the stored secret.
        store = MemoryStore(signedIn())
        assertEquals(DeviceAuth.Recovery.RETRY, setup(store).first.recover("device-secret-invalid", secretB))
        assertEquals(secretA, store.value!!.secret)
        assertEquals(DeviceAuth.Recovery.SIGNOUT, setup(store).first.recover("device-secret-invalid", secretA))
        assertNull(store.value)

        // Missing secret: register again and retry.
        store = MemoryStore(DeviceCredential(install, deviceId))
        assertEquals(DeviceAuth.Recovery.RETRY, setup(store, device(secretA)).first.recover("device-secret-required", null))
        assertEquals(secretA, store.value!!.secret)

        // The server won't hand the secret out again: forget the install.
        store = MemoryStore(DeviceCredential(install, deviceId))
        assertEquals(DeviceAuth.Recovery.SIGNOUT, setup(store, device(null)).first.recover("device-required", null))
        assertNull(store.value)

        // Needs a fresh sign-in: sign out but keep the install.
        store = MemoryStore(DeviceCredential(install, deviceId))
        assertEquals(DeviceAuth.Recovery.SIGNOUT, setup(store).first.recover("reauth-required", null))
        assertEquals(deviceId, store.value!!.id)
    }

    @Test
    fun `rotates an old secret with the current one`() {
        val store = MemoryStore(DeviceCredential(install, deviceId, secretA, 0))
        val day = 24L * 60 * 60 * 1000
        val (fresh, none) = setup(store, now = 29 * day)
        assertFalse(fresh.rotateIfDue())
        assertTrue(none.calls.isEmpty())
        val (auth, t) = setup(
            store,
            DeviceReply(200, null, JSONObject().put("deviceSecret", secretB).toString()),
            now = 31 * day,
        )
        assertTrue(auth.rotateIfDue())
        assertEquals("POST /v1/devices/$deviceId/secret", "${t.calls[0].method} ${t.calls[0].path}")
        assertEquals(secretA, t.calls[0].headers["x-device-secret"])
        assertEquals(DeviceCredential(install, deviceId, secretB, 31 * day), store.value)
        // A failed rotation keeps the old secret.
        val keep = MemoryStore(DeviceCredential(install, deviceId, secretA, 0))
        assertFalse(setup(keep, DeviceReply(500, null, ""), now = 31 * day).first.rotateIfDue())
        assertEquals(secretA, keep.value!!.secret)
    }

    @Test
    fun `sign-out revokes this device, and forgets it even offline`() {
        val store = MemoryStore(DeviceCredential(install, deviceId, secretA, 1))
        val (auth, t) = setup(store, DeviceReply(204, null, ""))
        auth.signOut()
        assertEquals("DELETE /v1/devices/$deviceId", "${t.calls[0].method} ${t.calls[0].path}")
        assertEquals(secretA, t.calls[0].headers["x-device-secret"])
        assertNull(store.value)

        val offline = MemoryStore(DeviceCredential(install, deviceId, secretA, 1))
        setup(offline).first.signOut()
        assertNull(offline.value)
    }

    @Test
    fun `only known reasons on a 401 count`() {
        assertEquals("device-revoked", DeviceAuth.reasonOf(401, " device-revoked "))
        assertNull(DeviceAuth.reasonOf(401, "something-else"))
        assertNull(DeviceAuth.reasonOf(403, "device-revoked"))
        assertNull(DeviceAuth.reasonOf(401, null))
    }

    @Test
    fun `stored credentials round-trip, and malformed ones are not registered`() {
        val c = DeviceCredential(install, deviceId, secretA, 5, "a@x.com")
        assertEquals(c, DeviceCredential.parse(c.toJson()))
        assertEquals(DeviceCredential("i", "d"), DeviceCredential.parse("""{"installId":"i","id":"d"}"""))
        for (raw in listOf(null, "", "nope", "{}", """{"installId":"i"}""", """{"installId":1,"id":"d"}""", """{"installId":"i","id":"d","secret":7}""")) {
            assertNull(raw, DeviceCredential.parse(raw))
        }
        // The secret never ends up in a log line.
        assertFalse(c.toString().contains(secretA))
    }

    @Test
    fun `device info is what the server accepts`() {
        assertEquals(DeviceInfo("Samsung SM-S921B", "SM-S921B", "15", "0.1.0"), DeviceAuth.deviceInfo("samsung", "SM-S921B", "15", "0.1.0"))
        // Model already names the maker; odd values are left out rather than rejected.
        val odd = DeviceAuth.deviceInfo("Google", "Google Pixel\u0007 9", "16 beta", "1.0 (dev)")
        assertEquals("Google Pixel 9", odd.name)
        assertNull(odd.model)
        assertNull(odd.osVersion)
        assertNull(odd.appVersion)
        assertEquals("Android phone", DeviceAuth.deviceInfo(null, null, null, null).name)
    }
}
