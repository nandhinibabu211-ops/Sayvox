import { ErrorEnvelope, SessionStartResponse } from "@sayvox/shared";
import type { StartedRedisContainer } from "@testcontainers/redis";
import { eq } from "drizzle-orm";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { loadEnv } from "../../src/config/env";
import { dictionaryTerms, sessions, settings, usageDaily, users } from "../../src/lib/db/schema";
import { ProviderError } from "../../src/lib/elevenlabs/token";
import { createLogger } from "../../src/lib/logger";
import { createUserResolver } from "../../src/modules/auth/users";
import { ConfigService } from "../../src/modules/config/service";
import { getUsedSeconds } from "../../src/modules/limits/store";
import { sweepAbandonedSessions } from "../../src/modules/session/sweeper";
import { createAudioCharger } from "../../src/modules/stream/charge";
import { takeTicket } from "../../src/modules/stream/ticket";
import { startPostgres, startRedis, type PgFixture } from "./helpers";

let pg: PgFixture;
let redisC: StartedRedisContainer;
let redis: Redis;
let clock = new Date("2026-11-25T10:00:00Z");
const mintToken = vi.fn(async ({ maxSessionSeconds }: { maxSessionSeconds: number }) => ({
  token: `sutkn_${maxSessionSeconds}`,
  expiresAt: new Date(clock.getTime() + 15 * 60_000),
}));

function app(
  opts: { killSwitch?: boolean; rate?: number; billing?: boolean; admins?: string[] } = {},
) {
  const env = loadEnv({
    DATABASE_URL: "x",
    REDIS_URL: "x",
    GCP_PROJECT_ID: "p",
    MIN_CLIENT_VERSION: "0.2.0",
    KILL_SWITCH: opts.killSwitch ? "true" : "false",
  });
  return buildApp({
    logger: createLogger({ level: "silent" }),
    // Test identity: the bearer token *is* the user id at the identity provider.
    auth: {
      verify: async (t) => ({ sub: t, email: `${t}@example.com`, emailVerified: true }),
      resolveUser: createUserResolver(pg.handle.db, { cacheMs: 0 }),
    },
    session: {
      db: pg.handle.db,
      redis,
      config: new ConfigService(env, redis, 0),
      mintToken,
      region: "us-east4",
      ...(opts.rate ? { rateLimitPerMinute: opts.rate } : {}),
      billingAvailable: opts.billing ?? false,
      adminEmails: opts.admins ?? [],
      now: () => clock,
    },
  });
}

const start = (a: ReturnType<typeof app>, user: string, version = "0.3.0") =>
  a.inject({
    method: "POST",
    url: "/v1/session/start",
    headers: { authorization: `Bearer ${user}`, "x-client-version": version },
    payload: {},
  });

const end = (a: ReturnType<typeof app>, user: string, id: string, payload: object) =>
  a.inject({
    method: "POST",
    url: `/v1/session/${id}/end`,
    headers: { authorization: `Bearer ${user}` },
    payload,
  });

const endBody = (audioSeconds: number, insertResult = "inserted") => ({
  audioSeconds,
  insertResult,
  mode: "dictation",
  targetApp: "notepad.exe",
  timings: { sttCommitMs: 210, releaseToInsertMs: 640 },
});

async function userId(sub: string): Promise<string> {
  const [u] = await pg.handle.db.select().from(users).where(eq(users.authProviderId, sub));
  return u!.id;
}

beforeAll(async () => {
  [pg, redisC] = await Promise.all([startPostgres(), startRedis()]);
  redis = new Redis(redisC.getConnectionUrl());
});

afterAll(async () => {
  await redis?.quit();
  await Promise.all([pg?.stop(), redisC?.stop()]);
});

beforeEach(async () => {
  clock = new Date("2026-11-25T10:00:00Z");
  mintToken.mockClear();
  await redis.flushall();
});

describe("POST /v1/session/start (T022)", () => {
  it("creates a session and returns a single-use token, keyterms and language hint", async () => {
    const a = app();
    await start(a, "u-start"); // creates the user
    const uid = await userId("u-start");
    await pg.handle.db
      .update(settings)
      .set({ languageHint: "en-IN" })
      .where(eq(settings.userId, uid));
    await pg.handle.db.insert(dictionaryTerms).values([
      { userId: uid, term: "Zoho", createdAt: new Date("2026-11-01") },
      { userId: uid, term: "Zia", createdAt: new Date("2026-11-02") },
    ]);

    const res = await start(a, "u-start");
    expect(res.statusCode).toBe(200);
    const body = SessionStartResponse.parse(res.json());
    // The Scribe token stays on the server; the client gets a one-time stream ticket.
    expect(JSON.stringify(body)).not.toContain("sutkn_300");
    const ticket = await takeTicket(redis, body.streamTicket);
    expect(ticket).toMatchObject({
      sessionId: body.sessionId,
      scribeToken: "sutkn_300",
      keytermsUsed: true,
      maxSessionSeconds: 300,
    });
    expect(await takeTicket(redis, body.streamTicket)).toBeNull(); // single use
    expect(body).toMatchObject({
      keyterms: ["Zia", "Zoho"],
      languageHint: "en-IN",
      maxSessionSeconds: 300,
    });
    const [row] = await pg.handle.db.select().from(sessions).where(eq(sessions.id, body.sessionId));
    expect(row).toMatchObject({ status: "started", keytermsUsed: true, region: "us-east4" });
    await a.close();
  });

  it("caps the session at the remaining daily quota", async () => {
    const a = app();
    await start(a, "u-near-cap");
    const uid = await userId("u-near-cap");
    await pg.handle.db
      .insert(usageDaily)
      .values({ userId: uid, day: "2026-11-25", audioSeconds: "590.00", requests: 50 });
    await redis.flushall(); // force rebuild from Postgres
    const res = await start(a, "u-near-cap");
    expect(res.json().maxSessionSeconds).toBe(10);
    expect(mintToken).toHaveBeenLastCalledWith({ maxSessionSeconds: 10 });
    await a.close();
  });

  it("returns 402 QUOTA_EXCEEDED with resetAt at the daily cap", async () => {
    const a = app();
    await start(a, "u-capped");
    const uid = await userId("u-capped");
    await pg.handle.db
      .insert(usageDaily)
      .values({ userId: uid, day: "2026-11-25", audioSeconds: "600.00", requests: 60 });
    await redis.flushall();
    const res = await start(a, "u-capped");
    expect(res.statusCode).toBe(402);
    expect(ErrorEnvelope.parse(res.json()).error).toMatchObject({
      code: "QUOTA_EXCEEDED",
      resetAt: "2026-11-26T00:00:00.000Z",
    });
    await a.close();
  });

  it("rate limits with 429 and retry-after", async () => {
    const a = app({ rate: 2 });
    expect((await start(a, "u-rate")).statusCode).toBe(200);
    expect((await start(a, "u-rate")).statusCode).toBe(200);
    const res = await start(a, "u-rate");
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    await a.close();
  });

  it("returns 503 KILL_SWITCH when paused", async () => {
    const a = app({ killSwitch: true });
    const res = await start(a, "u-kill");
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("KILL_SWITCH");
    await a.close();
  });

  it("returns 426 CLIENT_OUTDATED below the minimum version", async () => {
    const a = app();
    const res = await start(a, "u-old", "0.1.9");
    expect(res.statusCode).toBe(426);
    expect(res.json().error.code).toBe("CLIENT_OUTDATED");
    await a.close();
  });

  it("returns 503 PROVIDER_UNAVAILABLE when ElevenLabs fails", async () => {
    const a = app();
    mintToken.mockRejectedValueOnce(new ProviderError("elevenlabs", 500));
    const res = await start(a, "u-provider");
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("PROVIDER_UNAVAILABLE");
    await a.close();
  });

  it("requires auth", async () => {
    const a = app();
    const res = await a.inject({ method: "POST", url: "/v1/session/start", payload: {} });
    expect(res.statusCode).toBe(401);
    await a.close();
  });
});

describe("POST /v1/session/:id/end (T023)", () => {
  it("closes the session and counts the dictation; audio comes only from the stream proxy", async () => {
    const a = app();
    const { sessionId } = (await start(a, "u-end")).json();
    clock = new Date(clock.getTime() + 8_000);
    const res = await end(a, "u-end", sessionId, endBody(4.2));
    expect(res.statusCode).toBe(204);

    const [row] = await pg.handle.db.select().from(sessions).where(eq(sessions.id, sessionId));
    expect(row).toMatchObject({
      status: "completed",
      audioSeconds: null,
      releaseToInsertMs: 640,
      targetApp: "notepad.exe",
    });
    const uid = await userId("u-end");
    const [usage] = await pg.handle.db.select().from(usageDaily).where(eq(usageDaily.userId, uid));
    expect(usage).toMatchObject({ audioSeconds: "0.00", requests: 1 });
    await a.close();
  });

  it("ignores the client's audioSeconds, so under-reporting can't dodge the quota (SEC-03)", async () => {
    const a = app();
    const { sessionId } = (await start(a, "u-honest")).json();
    const uid = await userId("u-honest");
    // The proxy metered 42 s; the client claims 0.
    await createAudioCharger(
      pg.handle.db,
      redis,
    )({
      userId: uid,
      sessionId,
      seconds: 42,
      keytermsUsed: false,
      at: clock,
    });
    await end(a, "u-honest", sessionId, endBody(0));
    const [row] = await pg.handle.db.select().from(sessions).where(eq(sessions.id, sessionId));
    expect(row!.audioSeconds).toBe("42.00");
    const [usage] = await pg.handle.db.select().from(usageDaily).where(eq(usageDaily.userId, uid));
    expect(usage).toMatchObject({ audioSeconds: "42.00", requests: 1 });
    expect((await getUsedSeconds(redis, pg.handle.db, uid, clock)).day).toBe(42);
    await a.close();
  });

  it("charges a session's metered audio only once", async () => {
    const a = app();
    const { sessionId } = (await start(a, "u-once")).json();
    const uid = await userId("u-once");
    const charge = createAudioCharger(pg.handle.db, redis);
    const c = { userId: uid, sessionId, seconds: 10, keytermsUsed: true, at: clock };
    await charge(c);
    await charge(c);
    const [usage] = await pg.handle.db.select().from(usageDaily).where(eq(usageDaily.userId, uid));
    expect(usage!.audioSeconds).toBe("10.00");
    expect(Number(usage!.sttCostUsd)).toBeGreaterThan(0);
    // The same cost is kept on the session, for the admin's per-prompt breakdown.
    const [row] = await pg.handle.db.select().from(sessions).where(eq(sessions.id, sessionId));
    expect(row!.sttCostUsd).toBe(usage!.sttCostUsd);
    await a.close();
  });

  it("is idempotent: a repeated end changes nothing", async () => {
    const a = app();
    const { sessionId } = (await start(a, "u-idem")).json();
    clock = new Date(clock.getTime() + 10_000);
    expect((await end(a, "u-idem", sessionId, endBody(5))).statusCode).toBe(204);
    expect((await end(a, "u-idem", sessionId, endBody(5, "failed"))).statusCode).toBe(204);
    const uid = await userId("u-idem");
    const [usage] = await pg.handle.db.select().from(usageDaily).where(eq(usageDaily.userId, uid));
    expect(usage).toMatchObject({ requests: 1 });
    const [row] = await pg.handle.db.select().from(sessions).where(eq(sessions.id, sessionId));
    expect(row!.status).toBe("completed");
    await a.close();
  });

  it("returns 404 for another user's session", async () => {
    const a = app();
    const { sessionId } = (await start(a, "u-owner")).json();
    const res = await end(a, "u-intruder", sessionId, endBody(1));
    expect(res.statusCode).toBe(404);
    await a.close();
  });

  it("rejects bodies without timings", async () => {
    const a = app();
    const { sessionId } = (await start(a, "u-bad")).json();
    const res = await end(a, "u-bad", sessionId, { audioSeconds: 1, insertResult: "inserted" });
    expect(res.statusCode).toBe(400);
    await a.close();
  });
});

describe("abandoned-session sweeper (T033)", () => {
  it("marks unused pre-fetched sessions abandoned after token TTL + max session", async () => {
    const a = app();
    const { sessionId } = (await start(a, "u-sweep")).json();
    expect(
      await sweepAbandonedSessions(pg.handle.db, new Date(clock.getTime() + 10 * 60_000)),
    ).toBe(0);
    const n = await sweepAbandonedSessions(pg.handle.db, new Date(clock.getTime() + 21 * 60_000));
    expect(n).toBeGreaterThanOrEqual(1);
    const [row] = await pg.handle.db.select().from(sessions).where(eq(sessions.id, sessionId));
    expect(row!.status).toBe("abandoned");
    await a.close();
  });
});

describe("prompt limits and pay-as-you-go credits", () => {
  /** One full dictation: start, stream-proxy charge, end. Returns the session id. */
  async function dictate(a: ReturnType<typeof app>, sub: string, result = "inserted") {
    const res = await start(a, sub);
    if (res.statusCode !== 200) return { res, sessionId: null };
    const { sessionId } = res.json();
    await createAudioCharger(
      pg.handle.db,
      redis,
    )({
      userId: await userId(sub),
      sessionId,
      seconds: 3,
      keytermsUsed: false,
      at: clock,
    });
    await end(a, sub, sessionId, endBody(3, result));
    return { res, sessionId };
  }

  async function usePlanPrompts(sub: string, n: number) {
    const uid = await userId(sub);
    await pg.handle.db.insert(sessions).values(
      Array.from({ length: n }, () => ({
        userId: uid,
        startedAt: clock,
        status: "completed" as const,
        paidWith: "plan",
        meteredAt: clock,
        audioSeconds: "1.00",
      })),
    );
  }

  it("ends the 50-prompt trial, then spends credits, and refunds a failed one", async () => {
    const a = app({ billing: true });
    expect((await dictate(a, "u-trial")).res.statusCode).toBe(200);
    const uid = await userId("u-trial");
    const [first] = await pg.handle.db.select().from(sessions).where(eq(sessions.userId, uid));
    expect(first?.paidWith).toBe("plan");

    await usePlanPrompts("u-trial", 49);
    const blocked = await start(a, "u-trial");
    expect(blocked.statusCode).toBe(402);
    expect(ErrorEnvelope.parse(blocked.json()).error.message).toMatch(/50 free prompts/);

    await pg.handle.db.update(users).set({ promptCredits: 2 }).where(eq(users.id, uid));
    const paid = await dictate(a, "u-trial");
    expect(paid.res.statusCode).toBe(200);
    const [row] = await pg.handle.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, paid.sessionId!));
    expect(row?.paidWith).toBe("credit");
    expect(paid.res.json().maxSessionSeconds).toBe(300);
    let [u] = await pg.handle.db.select().from(users).where(eq(users.id, uid));
    expect(u?.promptCredits).toBe(1);

    await dictate(a, "u-trial", "failed");
    [u] = await pg.handle.db.select().from(users).where(eq(users.id, uid));
    expect(u?.promptCredits).toBe(1);
    await a.close();
  });

  it("doesn't limit prompts for owners or before payments are set up", async () => {
    await start(app(), "u-owner");
    await usePlanPrompts("u-owner", 60);
    expect((await start(app(), "u-owner")).statusCode).toBe(200);
    expect(
      (await start(app({ billing: true, admins: ["U-Owner@Example.com"] }), "u-owner")).statusCode,
    ).toBe(200);
    expect((await start(app({ billing: true }), "u-owner")).statusCode).toBe(402);
  });
});
