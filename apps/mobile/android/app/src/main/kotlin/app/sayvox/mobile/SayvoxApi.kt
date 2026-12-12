package app.sayvox.mobile

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.IOException

/** A failed Sayvox API call, with the server's error code (QUOTA_EXCEEDED, ...). */
class ApiFailure(val status: Int, val code: String?, val serverMessage: String?) :
    IOException("API $status ${code ?: ""}")

private val JSON_TYPE = "application/json".toMediaType()

/** One request with the user's ID token, the app version and `x-client-platform: android`. */
private fun sayvoxRequest(
    http: OkHttpClient,
    session: SessionStore,
    method: String,
    path: String,
    body: JSONObject?,
    headers: Map<String, String>,
    accept: String? = null,
): Response {
    val b = Request.Builder()
        .url(BuildConfig.API_BASE_URL.trimEnd('/') + path)
        .header("authorization", "Bearer ${session.idToken()}")
        .header("x-client-version", BuildConfig.VERSION_NAME)
        .header("x-client-platform", DeviceAuth.PLATFORM)
    for ((k, v) in headers) b.header(k, v)
    if (accept != null) b.header("accept", accept)
    val payload = body?.toString()?.toRequestBody(JSON_TYPE)
    when {
        method == "DELETE" -> b.delete()
        payload != null -> b.method(method, payload)
        method == "POST" -> b.post(ByteArray(0).toRequestBody(null))
    }
    return http.newCall(b.build()).execute()
}

/** DeviceAuth's way to the server (registration, rotation, sign-out). */
class SayvoxTransport(private val http: OkHttpClient, private val session: SessionStore) : DeviceTransport {
    override fun send(method: String, path: String, body: JSONObject?, headers: Map<String, String>): DeviceReply =
        sayvoxRequest(http, session, method, path, body, headers).use { res ->
            DeviceReply(res.code, res.header(DeviceAuth.AUTH_REASON_HEADER), res.body?.string() ?: "")
        }
}

/** The Sayvox API calls the phone makes: the same ones as apps/web/src/app.ts. */
class SayvoxApi(
    private val http: OkHttpClient,
    private val session: SessionStore,
    /** This install's device credential (H1); null keeps the old behaviour. */
    private val device: DeviceAuth? = null,
) {
    /**
     * With this install's device headers. On a device 401 the credential is repaired and the
     * call retried once; otherwise the user is signed out here (SessionStore.SignedOut).
     */
    private fun request(path: String, body: JSONObject?, accept: String? = null): Response {
        val method = if (body != null) "POST" else "GET"
        val d = device ?: return sayvoxRequest(http, session, method, path, body, emptyMap(), accept)
        var headers = d.headers()
        var res = sayvoxRequest(http, session, method, path, body, headers, accept)
        var reason = DeviceAuth.reasonOf(res.code, res.header(DeviceAuth.AUTH_REASON_HEADER)) ?: return res
        res.close()
        if (d.recover(reason, headers["x-device-secret"]) == DeviceAuth.Recovery.RETRY) {
            headers = d.headers()
            res = sayvoxRequest(http, session, method, path, body, headers, accept)
            reason = DeviceAuth.reasonOf(res.code, res.header(DeviceAuth.AUTH_REASON_HEADER)) ?: return res
            res.close()
            d.recover(reason, headers["x-device-secret"])
        }
        session.clear()
        throw SessionStore.SignedOut()
    }

    private fun failure(res: Response): ApiFailure {
        val err = try {
            JSONObject(res.body?.string() ?: "").optJSONObject("error")
        } catch (_: Exception) {
            null
        }
        return ApiFailure(res.code, err?.optString("code")?.ifEmpty { null }, err?.optString("message")?.ifEmpty { null })
    }

    data class StartedSession(
        val sessionId: String,
        val streamTicket: String,
        val languageHint: String?,
        val maxSessionSeconds: Int,
    )

    fun sessionStart(): StartedSession =
        request("/v1/session/start", JSONObject()).use { res ->
            if (!res.isSuccessful) throw failure(res)
            val j = JSONObject(res.body!!.string())
            StartedSession(
                j.getString("sessionId"),
                j.getString("streamTicket"),
                if (j.isNull("languageHint")) null else j.optString("languageHint", "").ifEmpty { null },
                j.optInt("maxSessionSeconds", 120),
            )
        }

    /** Streams the rewrite; null when it failed (the caller then uses the text as spoken). */
    fun rewrite(sessionId: String, transcript: String, mode: String, targetApp: String): RewriteSse.Result.Done? {
        val body = JSONObject()
            .put("sessionId", sessionId)
            .put("transcript", transcript)
            .put("mode", mode)
            .put("targetApp", targetApp)
        return try {
            request("/v1/rewrite", body, "text/event-stream").use { res ->
                if (!res.isSuccessful) return null
                val sse = RewriteSse()
                val src = res.body!!.source()
                var result: RewriteSse.Result? = null
                while (result == null) {
                    val line = src.readUtf8Line() ?: break
                    result = sse.line(line)
                }
                result as? RewriteSse.Result.Done
            }
        } catch (_: IOException) {
            null
        }
    }

    /** `POST /v1/support`: a problem report or feature idea from the Support screen. */
    fun support(body: JSONObject) {
        request("/v1/support", body).use { res ->
            if (!res.isSuccessful) throw failure(res)
        }
    }

    fun sessionEnd(sessionId: String, body: JSONObject) {
        try {
            request("/v1/session/$sessionId/end", body).close()
        } catch (_: IOException) {
            // Diagnostics only: usage is metered by /v1/stream.
        }
    }
}
