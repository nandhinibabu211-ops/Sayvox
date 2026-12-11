package app.sayvox.mobile

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ProtocolTest {
    @Test fun streamUrl() {
        assertEquals("wss://api.example/v1/stream", Protocol.streamUrl("https://api.example/"))
        assertEquals("ws://localhost:8787/v1/stream", Protocol.streamUrl("http://localhost:8787"))
    }

    @Test fun chunkCarriesEveryRequiredField() {
        val j = JSONObject(Protocol.chunkMessage("AAA=", true))
        assertEquals("input_audio_chunk", j.getString("message_type"))
        assertEquals("AAA=", j.getString("audio_base_64"))
        assertEquals(true, j.getBoolean("commit"))
        assertEquals(16_000, j.getInt("sample_rate"))
    }

    @Test fun peakReadsLittleEndianPcm16() {
        // samples: 0, 1000, -2000, -32768
        val pcm = byteArrayOf(0, 0, 0xE8.toByte(), 0x03, 0x30, 0xF8.toByte(), 0, 0x80.toByte())
        assertEquals(2000, Protocol.peak(pcm, 6))
        assertEquals(32_767, Protocol.peak(pcm, 8))
        assertEquals(0, Protocol.peak(pcm, 2))
    }

    @Test fun commitWaitMatchesTheWebClient() {
        assertEquals(14_000L, Protocol.commitWaitMs(0))
        // One minute of 16 kHz PCM16 in base64: 1_920_000 bytes → 2_560_000 chars.
        assertEquals(16_000L, Protocol.commitWaitMs(2_560_000))
    }

    @Test fun classifiesStreamMessages() {
        fun p(type: String, text: String? = null): Protocol.Event {
            val j = JSONObject().put("message_type", type)
            if (text != null) j.put("text", text)
            return Protocol.parseStreamMessage(j.toString())
        }
        assertEquals(Protocol.Event.Started, p("session_started"))
        assertEquals(Protocol.Event.Partial("hi"), p("partial_transcript", "hi"))
        assertEquals(Protocol.Event.Committed("Hello."), p("committed_transcript", "Hello."))
        assertEquals(Protocol.Event.NoAudio, p("insufficient_audio_activity"))
        assertEquals(Protocol.Event.TimeLimit, p("session_time_limit_exceeded"))
        assertEquals(Protocol.Event.Fatal("quota_exceeded"), p("quota_exceeded"))
        assertEquals(Protocol.Event.Retryable("rate_limited"), p("rate_limited"))
        assertEquals(Protocol.Event.Ignore, p("warning"))
        assertEquals(Protocol.Event.Ignore, p("committed_transcript_with_timestamps"))
        assertEquals(Protocol.Event.Rejected("something_new"), p("something_new"))
        assertEquals(Protocol.Event.Ignore, Protocol.parseStreamMessage("not json"))
    }

    private fun feed(sse: RewriteSse, raw: String): RewriteSse.Result? {
        var r: RewriteSse.Result? = null
        for (line in raw.split("\n")) r = sse.line(line) ?: r
        return r
    }

    @Test fun rewriteStreamDone() {
        val sse = RewriteSse()
        val tokens = mutableListOf<String>()
        var r: RewriteSse.Result? = null
        for (line in (
            ": ping\n\n" +
                "event: token\ndata: {\"text\":\"Hello \"}\n\n" +
                "event: fallback\ndata: {}\n\n" +
                "event: token\ndata: {\"text\":\"world.\"}\n\n" +
                "event: done\ndata: {\"model\":\"m1\",\"ttftMs\":120}\n\n"
            ).split("\n")
        ) {
            r = sse.line(line) { tokens += it } ?: r
        }
        assertEquals(RewriteSse.Result.Done("Hello world.", "m1", 120, true), r)
        assertEquals(listOf("Hello ", "Hello world."), tokens)
    }

    @Test fun rewriteStreamError() {
        assertEquals(RewriteSse.Result.Failed, feed(RewriteSse(), "event: error\ndata: {\"code\":\"x\"}\n\n"))
        assertNull(feed(RewriteSse(), "event: token\ndata: {\"text\":\"a\"}\n\n"))
    }

    @Test fun apiMessages() {
        assertEquals(
            "Daily limit reached. It resets automatically.",
            Messages.api(ApiFailure(429, "QUOTA_EXCEEDED", "Daily limit reached.")),
        )
        assertEquals(
            "The Sayvox server had a problem. Please try again.",
            Messages.api(ApiFailure(503, null, null)),
        )
    }
}
