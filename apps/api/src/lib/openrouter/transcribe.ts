import { OPENROUTER_BASE } from "./stream";

/**
 * Speech-to-text through OpenRouter's transcription endpoint (owner decision 2026-11-26:
 * OpenRouter instead of ElevenLabs; ADR-012). `POST /api/v1/audio/transcriptions` with the
 * audio as base64 WAV. Models are tried in order: the next one on a timeout, 429 or 5xx;
 * a 401/403 stops (the key is wrong, another model won't help).
 *
 * Privacy: every request asks for zero-data-retention providers that don't collect data,
 * like the rewrite calls (research R2). Audio and text are never logged.
 */
export const SAMPLE_RATE = 16_000;

/** 16 kHz mono PCM16 little-endian -> a WAV file. */
export function wav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export class TranscribeError extends Error {
  constructor(
    /** auth: the key is refused. unavailable: every model failed or timed out. */
    readonly kind: "auth" | "unavailable",
    readonly status?: number,
  ) {
    super(`transcription failed: ${kind}${status ? ` (${status})` : ""}`);
    this.name = "TranscribeError";
  }
}

export interface TranscribeRequest {
  pcm: Buffer;
  /** ISO 639-1, e.g. "en"; omitted = auto-detect. */
  language?: string | undefined;
  /** Dictionary terms (names, jargon). */
  keyterms: readonly string[];
  /** Override the model order (live partials use only the first, fastest model). */
  models?: readonly string[];
  /**
   * Gets OpenRouter's own words for a 402. Only for requests without user data (the startup
   * self-test): an error text could quote the request, and user content is never logged.
   */
  onPaymentRefused?: (model: string, message: string) => void;
}

export interface Transcript {
  text: string;
  model: string;
  costUsd: number;
}

export type Transcribe = (req: TranscribeRequest) => Promise<Transcript>;

/** Whisper-style models take vocabulary as a prompt; the others take `keyterms`. */
const promptStyle = (model: string) => /whisper|gpt-4o.*transcribe/.test(model);

export interface TranscribeAttempt {
  model: string;
  /** HTTP status, or "timeout" / "network" / "bad_body". */
  outcome: number | "timeout" | "network" | "bad_body";
  ms: number;
  /** Why OpenRouter answered 402. One of our own words, never its text. */
  reason?: PaymentReason;
}

export type PaymentReason =
  "insufficient_credits" | "needs_more_credit" | "key_limit" | "in_flight" | "other";

/** Sorts a 402 message into a fixed word that is safe to log for any request. */
export function paymentReason(message: string): PaymentReason {
  if (/in[- ]flight|concurren|reserv/i.test(message)) return "in_flight";
  if (/insufficient|never purchased/i.test(message)) return "insufficient_credits";
  if (/more credits|can only afford/i.test(message)) return "needs_more_credit";
  if (/limit/i.test(message)) return "key_limit";
  return "other";
}

/** OpenRouter's error text, shortened, without links or anything that looks like a key. */
async function errorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => undefined)) as
    { error?: { message?: unknown } } | null | undefined;
  const message = body?.error?.message;
  if (typeof message !== "string") return "";
  return message
    .replace(/https?:\/\/\S+/g, "[link]")
    .replace(/sk-[\w-]+/g, "[key]")
    .slice(0, 300);
}

/**
 * How long one model may take: 5 s plus 1 s per minute of audio. Two models and the Tanglish
 * pass (3 s) then fit inside the client's commit wait (scribeClient.ts `commitWaitMs`), so the
 * fallback model's answer still reaches the user.
 */
export function attemptTimeoutMs(pcmBytes: number): number {
  return 5_000 + Math.ceil((pcmBytes / (SAMPLE_RATE * 2) / 60) * 1_000);
}

export function createTranscriber(opts: {
  apiKey: string | undefined;
  models: readonly string[];
  fetchFn?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  /** Diagnostics hook (status codes and timings only). */
  onAttempt?: (a: TranscribeAttempt) => void;
}): Transcribe {
  const fetchFn = opts.fetchFn ?? fetch;
  return async (req) => {
    if (!opts.apiKey) throw new TranscribeError("unavailable");
    const models = req.models ?? opts.models;
    const audio = wav(req.pcm).toString("base64");
    let lastStatus: number | undefined;
    for (const model of models) {
      const terms = req.keyterms.slice(0, 100);
      const body = {
        model,
        input_audio: { data: audio, format: "wav" },
        ...(req.language ? { language: req.language } : {}),
        ...(terms.length
          ? promptStyle(model)
            ? { prompt: `Vocabulary: ${terms.join(", ")}.` }
            : { keyterms: terms }
          : {}),
        temperature: 0,
        provider: { zdr: true, data_collection: "deny", sort: "latency" },
      };
      const started = Date.now();
      const report = (outcome: TranscribeAttempt["outcome"], reason?: PaymentReason) =>
        opts.onAttempt?.({
          model,
          outcome,
          ms: Date.now() - started,
          ...(reason ? { reason } : {}),
        });
      let res: Response;
      try {
        res = await fetchFn(`${opts.baseUrl ?? OPENROUTER_BASE}/audio/transcriptions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${opts.apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? attemptTimeoutMs(req.pcm.length)),
        });
      } catch (err) {
        report((err as Error).name === "TimeoutError" ? "timeout" : "network");
        continue; // timeout or network: try the next model
      }
      if (res.status === 402) {
        const message = await errorMessage(res);
        report(402, paymentReason(message));
        req.onPaymentRefused?.(model, message);
        lastStatus = 402;
        continue;
      }
      report(res.status);
      if (res.status === 401 || res.status === 403) throw new TranscribeError("auth", res.status);
      if (!res.ok) {
        lastStatus = res.status;
        continue;
      }
      const out = (await res.json().catch(() => ({}))) as {
        text?: unknown;
        usage?: { cost?: unknown };
      };
      if (typeof out.text !== "string") {
        report("bad_body");
        lastStatus = res.status;
        continue;
      }
      return {
        text: out.text.trim(),
        model,
        costUsd: typeof out.usage?.cost === "number" ? out.usage.cost : 0,
      };
    }
    throw new TranscribeError("unavailable", lastStatus);
  };
}
