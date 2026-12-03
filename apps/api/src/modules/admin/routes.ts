import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Db } from "../../lib/db/client";
import { ApiError } from "../../plugins/errors";
import { requireUser } from "../auth/plugin";
import { llmCostUsd, type ModelPrice } from "../config/validateSlugs";
import { sttCostUsd } from "../limits/policy";

/**
 * GET /v1/admin/prompts: how many users there are, and the cost of each prompt they
 * submitted, for the owner's admin page (apps/web/admin.html). Costs only; no speech or
 * text is stored (Constitution I).
 *
 * Access: signed-in users whose email is in ADMIN_EMAILS. Identity Platform allows one
 * account per email, so this is safe as long as each listed email has its account.
 */

/** One finished dictation as stored (counts and costs only). */
export interface AdminPromptRecord {
  at: string;
  email: string;
  model: string | null;
  audioSeconds: number;
  keytermsUsed: boolean;
  inputTokens: number;
  outputTokens: number;
  /** Stored costs (US$); null on dictations from before they were stored per prompt. */
  sttCostUsd: number | null;
  llmCostUsd: number | null;
}

export interface AdminPromptRow {
  at: string;
  email: string;
  /** Speech-to-text: audio seconds x the speech-to-text rate (US$). */
  speechCostUsd: number;
  /** AI rewrite: input tokens x input price + output tokens x output price (US$). */
  aiCostUsd: number;
  /** speechCostUsd + aiCostUsd. */
  costUsd: number;
  /** True when worked out now from audio and tokens (older prompts), not stored. */
  estimated: boolean;
}

export interface AdminPromptsResponse {
  /** Accounts that aren't deleted, whether or not they have submitted a prompt. */
  totalUsers: number;
  /** Every finished prompt, newest first. */
  prompts: AdminPromptRow[];
  /** Rupees per US dollar; null when no rate could be fetched. */
  inrPerUsd: number | null;
}

const round5 = (n: number) => Math.round(n * 100_000) / 100_000;

/**
 * One prompt's cost: the stored numbers when present, else worked out from its audio
 * (speech-to-text rate) and tokens (the model's current OpenRouter price).
 */
export function promptCost(r: AdminPromptRecord, price: ModelPrice | undefined): AdminPromptRow {
  const speech = r.sttCostUsd ?? sttCostUsd(r.audioSeconds, r.keytermsUsed);
  const ai = r.llmCostUsd ?? (r.model ? llmCostUsd(price, r.inputTokens, r.outputTokens) : 0);
  return {
    at: r.at,
    email: r.email,
    speechCostUsd: round5(speech),
    aiCostUsd: round5(ai),
    costUsd: round5(speech + ai),
    estimated: r.sttCostUsd === null || (r.model !== null && r.llmCostUsd === null),
  };
}

export interface UsdInrRate {
  inrPerUsd: number;
  date: string;
}

export interface AdminReport {
  /** Every finished dictation, newest first. */
  prompts(): Promise<AdminPromptRecord[]>;
  /** Accounts that aren't deleted. */
  userCount(): Promise<number>;
}

export interface AdminDeps {
  /** Lower-case emails allowed to see the admin page. Empty = nobody. */
  adminEmails: readonly string[];
  report: AdminReport;
  /** USD→INR rate; null when unavailable (the page then shows dollars only). */
  usdInr?: () => Promise<UsdInrRate | null>;
  /** OpenRouter prices per model, for older prompts without a stored AI cost. */
  prices?: () => Map<string, ModelPrice>;
}

const RATE_URL = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR";
const RATE_TTL_MS = 6 * 3_600_000;

/**
 * USD→INR from Frankfurter (European Central Bank daily reference rates; free, no key).
 * The request carries no user data. Cached for 6 hours; on failure the last good rate is
 * kept, or null before the first success.
 */
export function createUsdInrRate(
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): () => Promise<UsdInrRate | null> {
  let cached: (UsdInrRate & { at: number }) | null = null;
  return async () => {
    if (cached && now() - cached.at < RATE_TTL_MS) return cached;
    try {
      const res = await fetchImpl(RATE_URL, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(`rate ${res.status}`);
      const body = (await res.json()) as { date?: unknown; rates?: { INR?: unknown } };
      const inr = Number(body.rates?.INR);
      if (!(inr > 0) || typeof body.date !== "string") throw new Error("bad rate");
      cached = { inrPerUsd: inr, date: body.date, at: now() };
    } catch {
      // Keep the last good rate (if any); cost in dollars still shows.
    }
    return cached;
  };
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const orNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export function createDbAdminReport(db: Db): AdminReport {
  return {
    async userCount() {
      const r = await db.execute(sql`SELECT count(*) AS n FROM users WHERE status <> 'deleted'`);
      return num(r.rows[0]?.["n"]);
    },
    async prompts() {
      const rows = await db.execute(sql`
        SELECT s.started_at, u.email, s.model_used, s.audio_seconds, s.keyterms_used,
          s.input_tokens, s.output_tokens, s.stt_cost_usd, s.llm_cost_usd
        FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.status IN ('completed', 'raw_fallback')
        ORDER BY s.started_at DESC`);
      return rows.rows.map((r) => ({
        at: new Date(String(r["started_at"])).toISOString(),
        email: String(r["email"]),
        model: r["model_used"] ? String(r["model_used"]) : null,
        audioSeconds: num(r["audio_seconds"]),
        keytermsUsed: r["keyterms_used"] === true,
        inputTokens: num(r["input_tokens"]),
        outputTokens: num(r["output_tokens"]),
        sttCostUsd: orNull(r["stt_cost_usd"]),
        llmCostUsd: orNull(r["llm_cost_usd"]),
      }));
    },
  };
}

export function registerAdminRoutes(app: FastifyInstance, deps: AdminDeps): void {
  const admins = new Set(deps.adminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));

  // GET /v1/admin/prompts: the number of users, and each prompt's cost, newest first.
  app.get("/v1/admin/prompts", async (req, reply): Promise<AdminPromptsResponse> => {
    const user = requireUser(req);
    if (!admins.has(user.email.toLowerCase())) {
      throw new ApiError("FORBIDDEN", "This account isn't an admin");
    }
    const [totalUsers, records, fx] = await Promise.all([
      deps.report.userCount(),
      deps.report.prompts(),
      deps.usdInr ? deps.usdInr().catch(() => null) : Promise.resolve(null),
    ]);
    const prices = deps.prices?.() ?? new Map<string, ModelPrice>();
    void reply.header("cache-control", "no-store");
    return {
      totalUsers,
      prompts: records.map((p) => promptCost(p, p.model ? prices.get(p.model) : undefined)),
      inrPerUsd: fx?.inrPerUsd ?? null,
    };
  });
}
