package app.sayvox.mobile

import android.util.Base64
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class ScribeFailure(val kind: String, val providerType: String? = null) :
    IOException("scribe $kind${providerType?.let { " ($it)" } ?: ""}")

/**
 * The phone's side of the metered `/v1/stream` proxy: the same protocol as ScribeSession in
 * packages/client/src/scribeClient.ts. Audio chunks are queued from the first moment of
 * the tap, sent once the server says `session_started`, and one dropped connection is
 * retried with a fresh ticket, replaying every chunk. Text is never logged.
 */
class ScribeStream(
    private val http: OkHttpClient,
    private val url: String,
    private val refreshTicket: () -> String,
    private val onPartial: (String) -> Unit,
) {
    private val lock = Object()
    private var ws: WebSocket? = null
    private var ready = false
    private val buffered = ArrayList<String>()
    private var sent = 0
    private var base64Chars = 0L
    private var commitRequested = false
    private var commitSentAt = 0L
    private var retried = false
    private var done = false
    private var result: String? = null
    private var failure: ScribeFailure? = null
    private val finished = CountDownLatch(1)
    var commitMs = 0L
        private set

    fun connect(ticket: String) {
        synchronized(lock) {
            if (done) return
            ready = false
            sent = 0
            val req = Request.Builder()
                .url(url)
                .header("Sec-WebSocket-Protocol", "${Protocol.STREAM_PROTOCOL}, $ticket")
                .build()
            // The lock is held until `ws` is set, so no message is handled before that.
            ws = http.newWebSocket(
                req,
                object : WebSocketListener() {
                    override fun onMessage(webSocket: WebSocket, text: String) = handle(webSocket, text)
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = drop(webSocket)
                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = drop(webSocket)
                },
            )
        }
    }

    private fun handle(socket: WebSocket, raw: String) {
        when (val e = Protocol.parseStreamMessage(raw)) {
            Protocol.Event.Started -> synchronized(lock) {
                if (socket !== ws) return
                ready = true
                flush()
            }
            is Protocol.Event.Partial -> if (socket === ws && !done) onPartial(e.text)
            is Protocol.Event.Committed -> finish(socket, e.text)
            Protocol.Event.NoAudio -> if (commitRequested) finish(socket, "")
            Protocol.Event.TimeLimit -> requestCommit()
            is Protocol.Event.Fatal -> fail(ScribeFailure("fatal", e.type))
            is Protocol.Event.Retryable -> drop(socket)
            is Protocol.Event.Rejected -> fail(ScribeFailure("rejected", e.type))
            Protocol.Event.Ignore -> {}
        }
    }

    /** Caller holds the lock. */
    private fun flush() {
        val socket = ws ?: return
        if (!ready) return
        while (sent < buffered.size) {
            socket.send(Protocol.chunkMessage(buffered[sent], false))
            sent++
        }
        if (commitRequested && commitSentAt == 0L) {
            commitSentAt = System.nanoTime()
            socket.send(Protocol.chunkMessage("", true))
        }
    }

    /** One 16 kHz mono PCM16 little-endian chunk. */
    fun sendChunk(pcm: ByteArray, length: Int) {
        val b64 = Base64.encodeToString(pcm, 0, length, Base64.NO_WRAP)
        synchronized(lock) {
            if (done || commitRequested) return
            base64Chars += b64.length
            buffered.add(b64)
            flush()
        }
    }

    private fun requestCommit() {
        synchronized(lock) {
            commitRequested = true
            flush()
        }
    }

    /** Release: blocks until the committed text (or a failure). */
    fun commit(): String {
        requestCommit()
        val wait = Protocol.commitWaitMs(synchronized(lock) { base64Chars })
        if (!finished.await(wait, TimeUnit.MILLISECONDS)) fail(ScribeFailure("timeout"))
        synchronized(lock) {
            failure?.let { throw it }
            return result ?: ""
        }
    }

    private fun drop(socket: WebSocket) {
        synchronized(lock) {
            if (socket !== ws || done) return
            ws = null
            if (retried) {
                failLocked(ScribeFailure("connection"))
                return
            }
            retried = true
            commitSentAt = 0
        }
        Thread {
            try {
                connect(refreshTicket())
            } catch (_: Exception) {
                fail(ScribeFailure("connection"))
            }
        }.start()
    }

    private fun finish(socket: WebSocket, text: String) {
        synchronized(lock) {
            if (socket !== ws || done) return
            done = true
            result = text
            commitMs = if (commitSentAt > 0) (System.nanoTime() - commitSentAt) / 1_000_000 else 0
            closeLocked()
        }
        finished.countDown()
    }

    fun fail(f: ScribeFailure) {
        synchronized(lock) { failLocked(f) }
    }

    private fun failLocked(f: ScribeFailure) {
        if (done) return
        done = true
        failure = f
        closeLocked()
        finished.countDown()
    }

    private fun closeLocked() {
        ws?.close(1000, null)
        ws = null
        // Drop buffered audio as soon as the utterance is over.
        buffered.clear()
    }

    fun abort() = fail(ScribeFailure("rejected", "aborted"))
}
