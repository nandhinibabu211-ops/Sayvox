import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { createLogger } from "../../src/lib/logger";
import {
  createUsdInrRate,
  promptCost,
  type AdminDeps,
  type AdminPromptRecord,
  type AdminReport,
} from "../../src/modules/admin/routes";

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
      ...(usdInr ? { usdInr } : {}),
      ...extra,
    },
  });
}

const get = (app: ReturnType<typeof makeApp>, who: string | null, query = "") =>
  app.inject({
    method: "GET",
    url: `/v1/admin/prompts${query}`,
    headers: who ? { authorization: `Bearer ${who}` } : {},
  });

const rec = (over: Partial<AdminPromptRecord> = {}): AdminPromptRecord => ({
  at: "2026-12-01T10:00:00.000Z",
  email: "a@x.com",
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
  const report = {
    prompts: vi.fn(async () => [
      rec(),
      rec({ at: "2026-12-01T09:00:00.000Z", sttCostUsd: null, llmCostUsd: null }),
    ]),
    userCount: vi.fn(async () => 7),
  };
  const prices = () => new Map([["google/gemini-3.6-flash", { prompt: 1e-7, completion: 5e-7 }]]);

  it("is only for admin emails (case-insensitive) and signed-in users", async () => {
    const app = makeApp(report);
    expect((await get(app, null)).statusCode).toBe(401);
    expect((await get(app, "someone")).statusCode).toBe(403);
    expect((await get(makeApp(report, []), "owner")).statusCode).toBe(403);
    expect(report.prompts).not.toHaveBeenCalled();
    expect((await get(app, "owner")).statusCode).toBe(200);
  });

  it("returns the number of users and each prompt's cost", async () => {
    const app = makeApp(report, undefined, async () => ({ inrPerUsd: 90, date: "2026-12-01" }), {
      prices,
    });
    const res = await get(app, "owner");
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({
      totalUsers: 7,
      prompts: [
        {
          at: "2026-12-01T10:00:00.000Z",
          email: "a@x.com",
          speechCostUsd: 0.0011,
          aiCostUsd: 0.00018,
          costUsd: 0.00128,
          estimated: false,
        },
        {
          at: "2026-12-01T09:00:00.000Z",
          email: "a@x.com",
          speechCostUsd: 0.0011,
          aiCostUsd: 0.00018,
          costUsd: 0.00128,
          estimated: true,
        },
      ],
      inrPerUsd: 90,
    });
  });

  it("still answers without a rupee rate", async () => {
    const failing = makeApp(report, undefined, async () => {
      throw new Error("down");
    });
    const res = await get(failing, "owner");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ inrPerUsd: null });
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
