import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../../lib/db/client";
import { ApiError } from "../../plugins/errors";
import { requireUser } from "../auth/plugin";

/**
 * GET /v1/admin/usage: usage per user for the owner's admin page (apps/web/admin.html).
 * Numbers only: counts, characters, tokens, minutes and cost. No speech or text is stored
 * anywhere (Constitution I), so none can be shown.
 *
 * Access: signed-in users whose email is in ADMIN_EMAILS. Identity Platform allows one
 * account per email, so this is safe as long as each listed email has its account.
 */

export interface AdminUserRow {
  email: string;
  /** Dictations that ended with text inserted (AI-rewritten or not). */
  dictations: number;
  /** Of those, the ones the AI turned into a prompt, email or clean text. */
  aiRewrites: number;
  /** Characters the speech-to-text model wrote. */
  speechChars: number;
  /** Characters the AI wrote back. */
  resultChars: number;
  inputTokens: number;
  outputTokens: number;
  audioMinutes: number;
  costUsd: number;
  lastActive: string | null;
}

export interface AdminDayRow {
  day: string;
  dictations: number;
  activeUsers: number;
  speechChars: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AdminUsageResponse {
  days: number;
  since: string;
  totals: Omit<AdminUserRow, "email" | "lastActive"> & { users: number };
  users: AdminUserRow[];
  daily: AdminDayRow[];
}

export interface AdminReport {
  usage(since: Date): Promise<Pick<AdminUsageResponse, "users" | "daily">>;
}

export interface AdminDeps {
  /** Lower-case emails allowed to see the admin page. Empty = nobody. */
  adminEmails: readonly string[];
  report: AdminReport;
  now?: () => Date;
}

const Query = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

export function createDbAdminReport(db: Db): AdminReport {
  return {
    async usage(since) {
      const done = sql`s.status IN ('completed', 'raw_fallback')`;
      const [users, costs, daily] = await Promise.all([
        db.execute(sql`
          SELECT u.id, u.email,
            count(*) FILTER (WHERE ${done}) AS dictations,
            count(*) FILTER (WHERE ${done} AND s.model_used IS NOT NULL) AS ai_rewrites,
            coalesce(sum(s.speech_chars), 0) AS speech_chars,
            coalesce(sum(s.result_chars), 0) AS result_chars,
            coalesce(sum(s.input_tokens), 0) AS input_tokens,
            coalesce(sum(s.output_tokens), 0) AS output_tokens,
            coalesce(sum(s.audio_seconds), 0) AS audio_seconds,
            max(s.started_at) FILTER (WHERE ${done}) AS last_active
          FROM users u JOIN sessions s ON s.user_id = u.id
          WHERE s.started_at >= ${since.toISOString()}
          GROUP BY u.id, u.email`),
        db.execute(sql`
          SELECT user_id, sum(llm_cost_usd + stt_cost_usd) AS cost
          FROM usage_daily WHERE day >= ${since.toISOString().slice(0, 10)}
          GROUP BY user_id`),
        db.execute(sql`
          SELECT to_char(date_trunc('day', s.started_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
            count(*) FILTER (WHERE ${done}) AS dictations,
            count(DISTINCT s.user_id) FILTER (WHERE ${done}) AS active_users,
            coalesce(sum(s.speech_chars), 0) AS speech_chars,
            coalesce(sum(s.input_tokens), 0) AS input_tokens,
            coalesce(sum(s.output_tokens), 0) AS output_tokens
          FROM sessions s
          WHERE s.started_at >= ${since.toISOString()}
          GROUP BY 1 ORDER BY 1 DESC`),
      ]);
      const cost = new Map(costs.rows.map((r) => [String(r["user_id"]), num(r["cost"])]));
      return {
        users: users.rows
          .map((r) => ({
            email: String(r["email"]),
            dictations: num(r["dictations"]),
            aiRewrites: num(r["ai_rewrites"]),
            speechChars: num(r["speech_chars"]),
            resultChars: num(r["result_chars"]),
            inputTokens: num(r["input_tokens"]),
            outputTokens: num(r["output_tokens"]),
            audioMinutes: Math.round((num(r["audio_seconds"]) / 60) * 10) / 10,
            costUsd: Math.round((cost.get(String(r["id"])) ?? 0) * 10_000) / 10_000,
            lastActive: r["last_active"] ? new Date(String(r["last_active"])).toISOString() : null,
          }))
          .filter((u) => u.dictations > 0 || u.costUsd > 0)
          .sort((a, b) => b.dictations - a.dictations || a.email.localeCompare(b.email)),
        daily: daily.rows
          .map((r) => ({
            day: String(r["day"]),
            dictations: num(r["dictations"]),
            activeUsers: num(r["active_users"]),
            speechChars: num(r["speech_chars"]),
            inputTokens: num(r["input_tokens"]),
            outputTokens: num(r["output_tokens"]),
          }))
          .filter((d) => d.dictations > 0),
      };
    },
  };
}

export function registerAdminRoutes(app: FastifyInstance, deps: AdminDeps): void {
  const admins = new Set(deps.adminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const now = deps.now ?? (() => new Date());

  app.get("/v1/admin/usage", async (req, reply): Promise<AdminUsageResponse> => {
    const user = requireUser(req);
    if (!admins.has(user.email.toLowerCase())) {
      throw new ApiError("FORBIDDEN", "This account isn't an admin");
    }
    const { days } = Query.parse(req.query);
    const since = new Date(now().getTime() - days * 86_400_000);
    const { users, daily } = await deps.report.usage(since);
    void reply.header("cache-control", "no-store");
    const sum = (k: keyof Omit<AdminUserRow, "email" | "lastActive">) =>
      Math.round(users.reduce((n, u) => n + u[k], 0) * 10_000) / 10_000;
    return {
      days,
      since: since.toISOString(),
      totals: {
        users: users.length,
        dictations: sum("dictations"),
        aiRewrites: sum("aiRewrites"),
        speechChars: sum("speechChars"),
        resultChars: sum("resultChars"),
        inputTokens: sum("inputTokens"),
        outputTokens: sum("outputTokens"),
        audioMinutes: sum("audioMinutes"),
        costUsd: sum("costUsd"),
      },
      users,
      daily,
    };
  });
}
