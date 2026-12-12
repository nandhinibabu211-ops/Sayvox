package app.sayvox.mobile

import org.json.JSONObject
import kotlin.math.ceil

/**
 * Pure pieces of the Sayvox wire protocol, shared with packages/client (scribeClient.ts,
 * rewriteClient.ts). Unit-tested in ProtocolTest.
 */
object Protocol {
    const val STREAM_PROTOCOL = "sayvox.stream.v1"
    const val SAMPLE_RATE = 16_000

    /** `https://api` → `wss://api/v1/stream`. */
    fun streamUrl(apiBaseUrl: String): String {
        val base = apiBaseUrl.trimEnd('/')
        return when {
            base.startsWith("https://") -> "wss://" + base.removePrefix("https://")
            base.startsWith("http://") -> "ws://" + base.removePrefix("http://")
            else -> base
        } + "/v1/stream"
    }

    fun chunkMessage(audioBase64: String, commit: Boolean): String =
        JSONObject()
            .put("message_type", "input_audio_chunk")
            .put("audio_base_64", audioBase64)
            .put("commit", commit)
            .put("sample_rate", SAMPLE_RATE)
            .toString()

    /** Loudest absolute sample in the first [len] bytes of little-endian PCM16. */
    fun peak(pcm: ByteArray, len: Int): Int {
        var max = 0
        var i = 0
        while (i + 1 < len) {
            val s = (pcm[i].toInt() and 0xFF) or (pcm[i + 1].toInt() shl 8)
            val a = if (s < 0) -s else s
            if (a > max) max = a
            i += 2
        }
        return minOf(max, 32_767)
    }

    /** Same wait as commitWaitMs() in scribeClient.ts. */
    fun commitWaitMs(audioBase64Chars: Long): Long {
        val seconds = (audioBase64Chars * 3.0 / 4.0) / (SAMPLE_RATE * 2)
        return 14_000L + ceil(seconds / 60.0 * 2_000.0).toLong()
    }

    val FATAL = setOf("auth_error", "quota_exceeded", "unaccepted_terms")
    val RETRYABLE =
        setOf("error", "rate_limited", "resource_exhausted", "queue_overflow", "transcriber_error")

    sealed interface Event {
        data object Started : Event
        data class Partial(val text: String) : Event
        data class Committed(val text: String) : Event
        data object NoAudio : Event
        data object TimeLimit : Event
        data class Fatal(val type: String) : Event
        data class Retryable(val type: String) : Event
        data class Rejected(val type: String) : Event
        data object Ignore : Event
    }

    /** One message from /v1/stream, classified the way ScribeSession.onMessage() does. */
    fun parseStreamMessage(raw: String): Event {
        val m = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return Event.Ignore
        }
        val type = m.optString("message_type", "")
        return when {
            type == "session_started" -> Event.Started
            type == "partial_transcript" -> Event.Partial(m.optString("text", ""))
            type == "committed_transcript" -> Event.Committed(m.optString("text", ""))
            type == "insufficient_audio_activity" -> Event.NoAudio
            type == "session_time_limit_exceeded" -> Event.TimeLimit
            type in FATAL -> Event.Fatal(type)
            type in RETRYABLE -> Event.Retryable(type)
            type.isEmpty() || type == "warning" || type.startsWith("committed_transcript") -> Event.Ignore
            else -> Event.Rejected(type)
        }
    }
}

/** Server-sent events of POST /v1/rewrite, fed line by line (rewriteClient.ts). */
class RewriteSse {
    sealed interface Result {
        data class Done(val text: String, val model: String, val ttftMs: Int, val fallbackUsed: Boolean) : Result
        data object Failed : Result
    }

    private val block = StringBuilder()
    private val text = StringBuilder()
    private var fallbackUsed = false

    val soFar: String get() = text.toString()

    /** Feed one line (without its newline). Returns a result once the stream is over. */
    fun line(line: String, onToken: (String) -> Unit = {}): Result? {
        if (line.isNotEmpty()) {
            block.append(line).append('\n')
            return null
        }
        val b = block.toString()
        block.setLength(0)
        val event = Regex("^event: (.+)$", RegexOption.MULTILINE).find(b)?.groupValues?.get(1)
        val data = Regex("^data: (.+)$", RegexOption.MULTILINE).find(b)?.groupValues?.get(1)
        if (event == null || data == null) return null // ": ping" heartbeats
        val json = try {
            JSONObject(data)
        } catch (_: Exception) {
            return Result.Failed
        }
        return when (event) {
            "token" -> {
                val t = json.optString("text", "")
                text.append(t)
                onToken(text.toString())
                null
            }
            "fallback" -> {
                fallbackUsed = true
                null
            }
            "done" ->
                Result.Done(
                    text.toString().trim(),
                    json.optString("model", ""),
                    json.optInt("ttftMs", 0),
                    fallbackUsed,
                )
            "error" -> Result.Failed
            else -> null
        }
    }
}
