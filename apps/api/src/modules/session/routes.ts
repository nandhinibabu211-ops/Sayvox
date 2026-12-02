import { SessionEndRequest, SessionStartRequest, type SessionStartResponse } from "@sayvox/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Db } from "../../lib/db/client";
import { dictionaryTerms, plans, sessions, settings, usageDaily, users } from "../../lib/db/schema";
import { type MintScribeToken, ProviderError } from "../../lib/elevenlabs/token";
import {
  releaseToInsertDuration,
  sessionStartDuration,
  sessionEndCounter,
  sttCommitDuration,
} from "../../lib/otel/metrics";
import { ApiError } from "../../plugins/errors";
import { requireUser } from "../auth/plugin";
import type { ConfigService } from "../config/service";
import { capKeyterms, decideAccess, type PlanLimits, type PlanPrompts } from "../limits/policy";
import { getUsedPrompts, getUsedSeconds, takeRateToken } from "../limits/store";
import { issueTicket } from "../stream/ticket";

export interface SessionDeps {
  db: Db;
  redis: Redis;
  config: ConfigService;
  mintToken: MintScribeToken;
  region: string;
  rateLimitPerMinute?: number;
  /** Prompt limits and the free trial apply only once payments work (Razorpay set up). */
  billingAvailable?: boolean;
  /** Owner accounts (ADMIN_EMAILS) aren't limited by prompts. */
  adminEmails?: readonly string[];
  now?: () => Date;
}

const QUOTA_MESSAGES = {
  trial_used: "Your 50 free prompts are used. Pick a plan or top up in Settings → Usage & Plan.",
  month_prompts: "This month's prompts are used. Top up or upgrade in Settings → Usage & Plan.",
  day: "Daily limit reached",
  month: "Monthly limit reached",
} as const;

const STATUS_FOR: Record<
  SessionEndRequest["insertResult"],
  "completed" | "raw_fallback" | "failed"
> = {
  inserted: "completed",
  raw_fallback: "raw_fallback",
  discarded: "failed",
  failed: "failed",
};

const IdParams = z.object({ id: z.uuid() });

export function registerSessionRoutes(app: FastifyInstance, deps: SessionDeps): void {
  const now = deps.now ?? (() => new Date());
  const planCache = new Map<string, { limits: PlanLimits & PlanPrompts; at: number }>();
  const owners = new Set(
    (deps.adminEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean),
  );

  async function planLimits(planId: string): Promise<PlanLimits & PlanPrompts> {
    const hit = planCache.get(planId);
    if (hit && Date.now() - hit.at < 60_000) return hit.limits;
    const [row] = await deps.db
      .select({
        dailyCapMinutes: plans.dailyCapMinutes,
        monthlyAudioMinutes: plans.monthlyAudioMinutes,
        monthlyPrompts: plans.monthlyPrompts,
        trialPrompts: plans.trialPrompts,
      })
      .from(plans)
      .where(eq(plans.id, planId));
    if (!row) throw new ApiError("INTERNAL", "Unknown plan");
    planCache.set(planId, { limits: row, at: Date.now() });
    return row;
  }

  // Story 2.4: quota check → session row + single-use Scribe token. Hot path (< 150 ms).
  app.post("/v1/session/start", async (req, reply) => {
    const started = performance.now();
    const user = requireUser(req);
    SessionStartRequest.parse(req.body ?? {});
    const at = now();

    const clientVersion = req.headers["x-client-version"];
    const cfg = await deps.config.clientConfig();
    if (cfg.killSwitch) throw new ApiError("KILL_SWITCH", cfg.killSwitchMessage ?? "Paused");
    if (typeof clientVersion === "string" && (await deps.config.isOutdated(clientVersion))) {
      throw new ApiError("CLIENT_OUTDATED", `Update to ${cfg.minClientVersion} or later`);
    }

    const rate = await takeRateToken(
      deps.redis,
      user.id,
      deps.rateLimitPerMinute ?? 30,
      at.getTime(),
    );
    if (!rate.allowed) {
      reply.header("retry-after", Math.ceil(rate.retryAfterMs / 1000));
      throw new ApiError("RATE_LIMITED", "Too many dictations; try again shortly", {
        resetAt: new Date(at.getTime() + rate.retryAfterMs),
      });
    }

    const billingAvailable = deps.billingAvailable ?? false;
    const isOwner = owners.has(user.email.toLowerCase());
    const countPrompts = billingAvailable && !isOwner;
    const [limits, used, usedPrompts, credits, prefs, terms] = await Promise.all([
      planLimits(user.planId),
      getUsedSeconds(deps.redis, deps.db, user.id, at),
      countPrompts
        ? getUsedPrompts(deps.db, user.id, at)
        : Promise.resolve({ month: 0, lifetime: 0 }),
      countPrompts
        ? deps.db
            .select({ credits: users.promptCredits })
            .from(users)
            .where(eq(users.id, user.id))
            .then((r) => r[0]?.credits ?? 0)
        : Promise.resolve(0),
      deps.db
        .select({ languageHint: settings.languageHint })
        .from(settings)
        .where(eq(settings.userId, user.id)),
      deps.db
        .select({ term: dictionaryTerms.term })
        .from(dictionaryTerms)
        .where(eq(dictionaryTerms.userId, user.id))
        .orderBy(desc(dictionaryTerms.createdAt))
        .limit(200),
    ]);

    const quota = decideAccess({
      plan: limits,
      usedSeconds: used,
      usedPrompts,
      credits,
      at,
      billingAvailable,
      isOwner,
    });
    if (!quota.ok) {
      throw new ApiError(
        "QUOTA_EXCEEDED",
        QUOTA_MESSAGES[quota.reason],
        quota.resetAt ? { resetAt: quota.resetAt } : {},
      );
    }
    const keyterms = capKeyterms(terms.map((t) => t.term));

    let token;
    let session;
    try {
      [token, [session]] = await Promise.all([
        deps.mintToken({ maxSessionSeconds: quota.maxSessionSeconds }),
        deps.db
          .insert(sessions)
          .values({
            userId: user.id,
            startedAt: at,
            keytermsUsed: keyterms.length > 0,
            maxSessionSeconds: quota.maxSessionSeconds,
            paidWith: quota.paidWith,
            region: deps.region,
            clientVersion: typeof clientVersion === "string" ? clientVersion.slice(0, 32) : null,
          })
          .returning({ id: sessions.id }),
      ]);
    } catch (err) {
      if (err instanceof ProviderError) {
        req.log.warn({ provider: err.provider, providerStatus: err.status }, "token mint failed");
        throw new ApiError("PROVIDER_UNAVAILABLE", "Speech service unavailable");
      }
      throw err;
    }
    if (!session) throw new ApiError("INTERNAL", "Session not created");

    // The Scribe token never leaves the server: the client gets a one-time ticket for the
    // metering proxy (/v1/stream, audit SEC-03), valid as long as the token.
    const languageHint = prefs[0]?.languageHint ?? null;
    const streamTicket = await issueTicket(
      deps.redis,
      {
        sessionId: session.id,
        userId: user.id,
        scribeToken: token.token,
        keyterms,
        languageHint,
        keytermsUsed: keyterms.length > 0,
        maxSessionSeconds: quota.maxSessionSeconds,
      },
      Math.max(1, (token.expiresAt.getTime() - Date.now()) / 1000),
    );
    const body: SessionStartResponse = {
      sessionId: session.id,
      streamTicket,
      expiresAt: token.expiresAt.toISOString(),
      keyterms,
      languageHint,
      maxSessionSeconds: quota.maxSessionSeconds,
    };
    sessionStartDuration().record(performance.now() - started);
    return body;
  });

  // Story 2.5: close the session with client timings; idempotent.
  app.post("/v1/session/:id/end", async (req, reply) => {
    const user = requireUser(req);
    const { id } = IdParams.parse(req.params);
    const body = SessionEndRequest.parse(req.body);
    const at = now();

    const result = await deps.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          userId: sessions.userId,
          status: sessions.status,
          paidWith: sessions.paidWith,
          meteredAt: sessions.meteredAt,
          audioSeconds: sessions.audioSeconds,
        })
        .from(sessions)
        .where(eq(sessions.id, id))
        .for("update");
      if (!row || row.userId !== user.id) throw new ApiError("NOT_FOUND", "Session not found");
      if (row.status !== "started") return { transitioned: false };

      await tx
        .update(sessions)
        .set({
          status: STATUS_FOR[body.insertResult],
          endedAt: at,
          mode: body.mode ?? null,
          targetApp: body.targetApp ?? null,
          sttCommitMs: body.timings.sttCommitMs,
          releaseToInsertMs: body.timings.releaseToInsertMs,
          ...(body.clientVersion ? { clientVersion: body.clientVersion } : {}),
        })
        .where(and(eq(sessions.id, id), eq(sessions.status, "started")));

      // A failed dictation paid with a credit gets the credit back (it was spent when the
      // audio was charged).
      if (
        STATUS_FOR[body.insertResult] === "failed" &&
        row.paidWith === "credit" &&
        row.meteredAt &&
        Number(row.audioSeconds ?? 0) > 0
      ) {
        await tx
          .update(users)
          .set({ promptCredits: sql`${users.promptCredits} + 1` })
          .where(eq(users.id, user.id));
      }

      // Audio seconds and STT cost are charged by the /v1/stream proxy from what it actually
      // forwarded (audit SEC-03), never from the client's `audioSeconds`. Only count the
      // dictation here.
      await tx
        .insert(usageDaily)
        .values({ userId: user.id, day: at.toISOString().slice(0, 10), requests: 1 })
        .onConflictDoUpdate({
          target: [usageDaily.userId, usageDaily.day],
          set: { requests: sql`${usageDaily.requests} + 1` },
        });
      return { transitioned: true };
    });

    if (result.transitioned) {
      const attrs = { mode: body.mode ?? "dictation", result: body.insertResult };
      releaseToInsertDuration().record(body.timings.releaseToInsertMs, attrs);
      sttCommitDuration().record(body.timings.sttCommitMs, attrs);
      sessionEndCounter().add(1, { ...attrs, scribe_retried: body.scribeRetried === true });
    }
    return reply.code(204).send();
  });
}
