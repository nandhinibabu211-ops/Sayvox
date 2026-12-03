import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { createLogger } from "../../src/lib/logger";
import {
  createUsdInrRate,
  promptCost,
  type AdminDeps,
  type AdminPromptRecord,
  type AdminReport,
  type AdminUserRow,
} from "../../src/modules/admin/routes";

const row = (email: string, over: Partial<AdminUserRow> = {}): AdminUserRow => ({
  email,
  plan: "Free trial",
  credits: 0,
  dictations: 2,
  aiRewrites: 1,
  speechChars: 100,
  resultChars: 250,
  inputTokens: 900,
  outputTokens: 120,
  audioMinutes: 0.5,
  costUsd: 0.0123,
  lastActive: "2026-12-01T10:00:00.000Z",
  ...over,
});

function makeApp(
  report: AdminReport,
  adminEmails = ["Owner@Example.com"],
  usdInr?: AdminDeps["usdInr"],
  extra: Partial<AdminDeps> = {},
) {
  return buildApp({
    logger: createLogger({ level: "silent" }),
    auth: {
      verify: async (t) => ({ sub: t, email: `${t}@example.com`, emailVerified: false }),
      resolveUser: async (id) => ({
        id: `u-${id.sub}`,
        authProviderId: id.sub,
        email: id.email,
        planId: "free",
        status: "active",
      }),
    },
    admin: {
      adminEmails,
      report,
      now: () => new Date("2026-12-02T00:00:00Z"),
      ...(usdInr ? { usdInr } : {}),
      ...extra,
    },
  });
}

const get = (
  app: ReturnType<typeof makeApp>,
  who: string | null,
  query = "",
  path = "/v1/admin/usage",
) =>
  app.inject({
    method: "GET",
    url: `${path}${query}`,
    headers: who ? { authorization: `Bearer ${who}` } : {},
  });

describe("GET /v1/admin/usage", () => {
  const report = {
    usage: vi.fn(async () => ({
      users: [row("a@x.com"), row("b@x.com", { dictations: 3, costUsd: 0.0001 })],
      daily: [
        {
          day: "2026-12-01",
          dictations: 5,
          activeUsers: 2,
          speechChars: 200,
          inputTokens: 1800,
          outputTokens: 240,
        },
      ],
    })),
    prompts: vi.fn(async () => ({ prompts: [], count: 0 })),
  };

  it("is only for admin emails (case-insensitive) and signed-in users", async () => {
    const app = makeApp(report);
    expect((await get(app, null)).statusCode).toBe(401);
    expect((await get(app, "someone")).statusCode).toBe(403);
    expect((await get(makeApp(report, []), "owner")).statusCode).toBe(403);
    expect(report.usage).not.toHaveBeenCalled();
    expect((await get(app, "owner")).statusCode).toBe(200);
  });

  it("totals the users over the chosen number of days", async () => {
    const res = await get(makeApp(report), "owner", "?days=7");
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.json();
    expect(report.usage).toHaveBeenLastCalledWith(new Date("2026-11-25T00:00:00Z"));
    expect(body).toMatchObject({
      days: 7,
      totals: {
        users: 2,
        dictations: 5,
        aiRewrites: 2,
        speechChars: 200,
        resultChars: 500,
        inputTokens: 1800,
        outputTokens: 240,
        audioMinutes: 1,
        costUsd: 0.0124,
      },
    });
    expect(body.users).toHaveLength(2);
    expect(body.daily[0].day).toBe("2026-12-01");
  });

  it("rejects a range outside 1 to 365 days", async () => {
    expect((await get(makeApp(report), "owner", "?days=0")).statusCode).toBe(400);
    expect((await get(makeApp(report), "owner", "?days=999")).statusCode).toBe(400);
  });

  it("adds the rupee rate when there is one, and null when there isn't", async () => {
    const withRate = makeApp(report, undefined, async () => ({
      inrPerUsd: 92.5,
      date: "2026-12-01",
    }));
    expect((await get(withRate, "owner")).json()).toMatchObject({
      inrPerUsd: 92.5,
      rateDate: "2026-12-01",
    });
    const failing = makeApp(report, undefined, async () => {
      throw new Error("down");
    });
    const res = await get(failing, "owner");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ inrPerUsd: null, rateDate: null });
  });
});

const rec = (over: Partial<AdminPromptRecord> = {}): AdminPromptRecord => ({
  at: "2026-12-01T10:00:00.000Z",
  email: "a@x.com",
  mode: "prompt",
  model: "google/gemini-3.6-flash",
  audioSeconds: 18,
  keytermsUsed: false,
  inputTokens: 800,
  outputTokens: 200,
  sttCostUsd: 0.0011,
  llmCostUsd: 0.00018,
  ...over,
});

describe("promptCost", () => {
  const price = { prompt: 0.0000001, completion: 0.0000005 };

  it("adds the stored speech-to-text and AI costs", () => {
    expect(promptCost(rec(), price)).toMatchObject({
      speechCostUsd: 0.0011,
      aiCostUsd: 0.00018,
      costUsd: 0.00128,
      estimated: false,
    });
  });

  it("works older prompts out from audio and tokens", () => {
    // 18 s at $0.22/h = $0.0011; 800 x 0.0000001 + 200 x 0.0000005 = $0.00018.
    expect(promptCost(rec({ sttCostUsd: null, llmCostUsd: null }), price)).toMatchObject({
      speechCostUsd: 0.0011,
      aiCostUsd: 0.00018,
      costUsd: 0.00128,
      estimated: true,
    });
  });

  it("charges no AI cost to a prompt without a rewrite", () => {
    expect(
      promptCost(rec({ model: null, llmCostUsd: null, inputTokens: 0, outputTokens: 0 }), price),
    ).toMatchObject({ aiCostUsd: 0, costUsd: 0.0011, estimated: false });
  });
});

describe("GET /v1/admin/prompts", () => {
  const path = "/v1/admin/prompts";
  const report = {
    usage: vi.fn(async () => ({ users: [], daily: [] })),
    prompts: vi.fn(async () => ({
      prompts: [rec(), rec({ at: "2026-12-01T09:00:00.000Z", sttCostUsd: null, llmCostUsd: null })],
      count: 2,
    })),
  };
  const prices = () => new Map([["google/gemini-3.6-flash", { prompt: 1e-7, completion: 5e-7 }]]);

  it("is only for admins", async () => {
    const app = makeApp(report);
    expect((await get(app, null, "", path)).statusCode).toBe(401);
    expect((await get(app, "someone", "", path)).statusCode).toBe(403);
    expect(report.prompts).not.toHaveBeenCalled();
  });

  it("lists each prompt's cost and the total, filtered by user", async () => {
    const app = makeApp(report, undefined, async () => ({ inrPerUsd: 90, date: "2026-12-01" }), {
      prices,
    });
    const res = await get(app, "owner", "?days=7&email=%20A@X.com", path);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(report.prompts).toHaveBeenLastCalledWith(
      new Date("2026-11-25T00:00:00Z"),
      "a@x.com",
      1000,
    );
    const body = res.json();
    expect(body).toMatchObject({ days: 7, email: "a@x.com", count: 2, inrPerUsd: 90 });
    expect(body.prompts.map((p: { costUsd: number }) => p.costUsd)).toEqual([0.00128, 0.00128]);
    expect(body.prompts[1].estimated).toBe(true);
    expect(body.totalUsd).toBe(0.00256);
  });

  it("lists everyone without a user filter", async () => {
    await get(makeApp(report), "owner", "", path);
    expect(report.prompts).toHaveBeenLastCalledWith(expect.any(Date), null, 1000);
  });
});

describe("createUsdInrRate", () => {
  const ok = (inr: number) =>
    new Response(JSON.stringify({ base: "USD", date: "2026-12-01", rates: { INR: inr } }));

  it("caches for 6 hours and keeps the last good rate when the source fails", async () => {
    let t = 0;
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ok(92.5))
      .mockResolvedValueOnce(new Response("no", { status: 500 }))
      .mockResolvedValueOnce(ok(93));
    const rate = createUsdInrRate(fetchImpl, () => t);
    expect(await rate()).toMatchObject({ inrPerUsd: 92.5, date: "2026-12-01" });
    t = 3_600_000;
    expect(await rate()).toMatchObject({ inrPerUsd: 92.5 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    t = 7 * 3_600_000;
    expect(await rate()).toMatchObject({ inrPerUsd: 92.5 });
    t = 14 * 3_600_000;
    expect(await rate()).toMatchObject({ inrPerUsd: 93 });
  });

  it("returns null before the first success, and ignores a bad body", async () => {
    const rate = createUsdInrRate(
      vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ rates: {} }))),
    );
    expect(await rate()).toBeNull();
  });
});
