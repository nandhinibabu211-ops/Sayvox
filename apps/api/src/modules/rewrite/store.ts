import type { Mode, Preset } from "@sayvox/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../../lib/db/client";
import { dictionaryTerms, sessions, settings, usageDaily } from "../../lib/db/schema";
import { capKeyterms } from "../limits/policy";

export interface RewriteResult {
  mode: Mode;
  targetApp: string;
  modelUsed: string | null;
  fallbackUsed: boolean;
  inputTokens: number;
  outputTokens: number;
  /** Characters of rewritten text sent back (a count only). */
  resultChars: number;
  ttftMs: number | null;
  totalMs: number;
  llmCostUsd: number;
}

export interface RewritePrefs {
  preset: Preset;
  languageHint: string | null;
  /** Dictionary, newest first. Sent with the rewrite so misheard terms can be fixed. */
  vocabulary: string[];
}

/** What /v1/rewrite needs from storage; a DB implementation below, fakes in tests. */
export interface RewriteStore {
  /** The session's status if it belongs to `userId`, else null. */
  sessionStatus(userId: string, sessionId: string): Promise<string | null>;
  prefs(userId: string): Promise<RewritePrefs>;
  record(userId: string, sessionId: string, result: RewriteResult, at: Date): Promise<void>;
}

export function createDbRewriteStore(db: Db): RewriteStore {
  return {
    async sessionStatus(userId, sessionId) {
      const [row] = await db
        .select({ status: sessions.status })
        .from(sessions)
        .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
      return row?.status ?? null;
    },
    async prefs(userId) {
      const [[row], terms] = await Promise.all([
        db
          .select({ preset: settings.preset, languageHint: settings.languageHint })
          .from(settings)
          .where(eq(settings.userId, userId)),
        db
          .select({ term: dictionaryTerms.term })
          .from(dictionaryTerms)
          .where(eq(dictionaryTerms.userId, userId))
          .orderBy(desc(dictionaryTerms.createdAt))
          .limit(200),
      ]);
      return {
        preset: row?.preset ?? "balanced",
        languageHint: row?.languageHint ?? null,
        vocabulary: capKeyterms(terms.map((t) => t.term)),
      };
    },
    async record(userId, sessionId, r, at) {
      // Metadata only (Constitution I): no transcript or rewrite text.
      await db.transaction(async (tx) => {
        await tx
          .update(sessions)
          .set({
            mode: r.mode,
            targetApp: r.targetApp,
            modelUsed: r.modelUsed,
            fallbackUsed: r.fallbackUsed,
            inputTokens: r.inputTokens,
            outputTokens: r.outputTokens,
            resultChars: r.resultChars,
            ttftMs: r.ttftMs,
            totalMs: r.totalMs,
            llmCostUsd: r.llmCostUsd.toFixed(5),
          })
          .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
        if (r.llmCostUsd > 0) {
          await tx
            .insert(usageDaily)
            .values({
              userId,
              day: at.toISOString().slice(0, 10),
              llmCostUsd: r.llmCostUsd.toFixed(5),
            })
            .onConflictDoUpdate({
              target: [usageDaily.userId, usageDaily.day],
              set: { llmCostUsd: sql`${usageDaily.llmCostUsd} + excluded.llm_cost_usd` },
            });
        }
      });
    },
  };
}
