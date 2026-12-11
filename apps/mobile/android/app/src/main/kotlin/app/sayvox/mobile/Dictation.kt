package app.sayvox.mobile

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import okhttp3.OkHttpClient
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.Future

/**
 * One tap of the keyboard's mic: record → `/v1/stream` → cleanup → (rewrite) → text.
 * The same steps as the web app's hold-to-talk (apps/web/src/app.ts), started by one tap
 * and finished by the next. Audio lives only in memory for the length of the utterance.
 */
class Dictation(
    private val http: OkHttpClient,
    private val api: SayvoxApi,
    private val listener: Listener,
) {
    interface Listener {
        fun onListening()
        fun onWorking()
        fun onResult(text: String, mode: String)
        /** `detail` is for the "Last problem" line: error kinds only, never what was said. */
        fun onError(message: String, detail: String)
    }

    private val worker = Executors.newSingleThreadExecutor()
    @Volatile private var current: Run? = null

    val active: Boolean get() = current != null

    private inner class Run(val mode: String, val targetApp: String) {
        val startedAt = SystemClock.elapsedRealtime()
        @Volatile var released = false
        val stream = ScribeStream(
            http,
            Protocol.streamUrl(BuildConfig.API_BASE_URL),
            refreshTicket = { api.sessionStart().streamTicket },
            onPartial = {},
        )
        lateinit var session: Future<SayvoxApi.StartedSession>
        var recorder: Thread? = null
        @Volatile var audioBytes = 0L
        /** Loudest sample heard, 0..32767; near 0 means the mic gave silence. */
        @Volatile var peak = 0
    }

    @SuppressLint("MissingPermission") // checked by the keyboard before each start
    fun start(mode: String, targetApp: String) {
        if (current != null) return
        val r = Run(mode, targetApp)
        current = r
        // Mic first, so the first words aren't lost while the session starts.
        r.recorder = Thread { record(r) }.also { it.start() }
        r.session = worker.submit<SayvoxApi.StartedSession> {
            try {
                api.sessionStart().also { r.stream.connect(it.streamTicket) }
            } catch (e: Exception) {
                // Say so now, not only after the second tap.
                abandon(r, Messages.forError(e), "session: ${e.javaClass.simpleName} ${(e as? ApiFailure)?.code ?: ""}")
                throw e
            }
        }
        listener.onListening()
    }

    /** A run that can't work: stop it and tell the user right away. */
    private fun abandon(r: Run, message: String, detail: String) {
        if (current !== r) return
        r.released = true
        r.stream.abort()
        current = null
        listener.onError(message, detail)
    }

    @SuppressLint("MissingPermission")
    private fun record(r: Run) {
        var rec: AudioRecord? = null
        try {
            val minBuf = AudioRecord.getMinBufferSize(
                Protocol.SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            val chunk = Protocol.SAMPLE_RATE / 10 * 2 // 100 ms of PCM16
            rec = AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                Protocol.SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(minBuf, chunk * 4),
            )
            if (rec.state != AudioRecord.STATE_INITIALIZED) throw IllegalStateException("AudioRecord not initialized")
            val buf = ByteArray(chunk)
            rec.startRecording()
            if (rec.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                throw IllegalStateException("not recording (mic busy or blocked)")
            }
            var total = 0L
            while (!r.released) {
                val n = rec.read(buf, 0, buf.size)
                if (n < 0) throw IllegalStateException("read error $n")
                if (n > 0 && !r.released) {
                    r.stream.sendChunk(buf, n)
                    total += n
                    r.peak = maxOf(r.peak, Protocol.peak(buf, n))
                }
            }
            r.audioBytes = total
        } catch (e: Throwable) {
            abandon(r, MIC_PROBLEM, "mic: ${e.javaClass.simpleName} ${e.message ?: ""}")
        } finally {
            runCatching { rec?.stop() }
            runCatching { rec?.release() }
        }
    }

    /** Second tap: finish and deliver the text. */
    fun stop() {
        val r = current ?: return
        r.released = true
        listener.onWorking()
        worker.execute { finish(r) }
    }

    /** Throws away the recording (keyboard closed). */
    fun cancel() {
        val r = current ?: return
        r.released = true
        r.stream.abort()
        current = null
    }

    private fun finish(r: Run) {
        if (current !== r) return // already stopped with an error
        val releasedAt = SystemClock.elapsedRealtime()
        var sessionId: String? = null
        var insertResult = "failed"
        try {
            r.recorder?.join(1_000)
            val s = r.session.get()
            sessionId = s.sessionId
            val committed = r.stream.commit()
            var text = Cleanup.cleanup(committed)
            if (text.isBlank()) {
                insertResult = "discarded"
                listener.onError(
                    if (r.audioBytes > 0 && r.peak == 0) {
                        "The microphone gave Sayvox only silence. Close any call or app using the mic, then try again."
                    } else {
                        "Didn't catch anything. Tap the mic, speak, then tap it again."
                    },
                    "empty transcript, ${r.audioBytes / 32_000}s of audio, loudest ${r.peak * 100 / 32_767}%",
                )
                return
            }
            if (r.mode != "dictation" || Cleanup.needsSmartDictation(text, s.languageHint)) {
                val done = api.rewrite(s.sessionId, text, r.mode, r.targetApp)
                if (done != null && done.text.isNotBlank()) {
                    text = done.text
                    insertResult = "inserted"
                } else {
                    insertResult = "raw_fallback"
                }
            } else {
                insertResult = "inserted"
            }
            listener.onResult(text, r.mode)
        } catch (e: Exception) {
            r.stream.abort()
            val cause = if (e is java.util.concurrent.ExecutionException) e.cause ?: e else e
            val kind = (cause as? ScribeFailure)?.let { "${it.kind} ${it.providerType ?: ""}" }
                ?: (cause as? ApiFailure)?.code ?: ""
            listener.onError(Messages.forError(cause), "finish: ${cause.javaClass.simpleName} $kind")
        } finally {
            current = null
            val id = sessionId
            if (id != null) {
                api.sessionEnd(
                    id,
                    JSONObject()
                        .put("audioSeconds", (releasedAt - r.startedAt) / 1000.0)
                        .put("mode", r.mode)
                        .put("targetApp", r.targetApp)
                        .put("insertResult", insertResult)
                        .put(
                            "timings",
                            JSONObject()
                                .put("sttCommitMs", r.stream.commitMs)
                                .put("releaseToInsertMs", SystemClock.elapsedRealtime() - releasedAt),
                        )
                        .put("clientVersion", BuildConfig.VERSION_NAME),
                )
            }
        }
    }
}

const val MIC_PROBLEM =
    "Sayvox can't use the microphone. Close other apps using it, or allow it in the Sayvox app."

/** Plain-language errors, as in apps/web/src/appMessages.ts. */
object Messages {
    fun forError(e: Throwable): String =
        when (e) {
            is SessionStore.SignedOut -> "You're signed out. Open Sayvox and sign in."
            is ScribeFailure ->
                if (e.kind == "mic") "Sayvox can't use the microphone. Allow it in the Sayvox app."
                else if (e.providerType == "quota_exceeded") "You've reached your Sayvox limit. It resets automatically."
                else "Speech recognition failed. Try again."
            is ApiFailure -> api(e)
            is java.io.IOException -> "Can't reach the Sayvox server. Check your connection and try again."
            else -> "Something went wrong. Please try again."
        }

    fun api(e: ApiFailure): String =
        when (e.code) {
            "PROVIDER_UNAVAILABLE" -> "Speech recognition isn't connected on this server yet. Please try again later."
            "QUOTA_EXCEEDED" -> {
                val m = (e.serverMessage ?: "Limit reached").removeSuffix(".")
                if (m.lowercase().endsWith("limit reached")) "$m. It resets automatically." else "$m."
            }
            "RATE_LIMITED" -> "Too many dictations in a row. Wait a few seconds and try again."
            "KILL_SWITCH" -> e.serverMessage ?: "Sayvox is temporarily paused."
            "UNAUTHENTICATED" -> "Your sign-in expired. Open Sayvox, sign out and sign in again."
            "CLIENT_OUTDATED" -> "This Sayvox app is out of date. Download the new version from the website."
            else -> if (e.status >= 500) "The Sayvox server had a problem. Please try again." else "Something went wrong. Please try again."
        }
}
