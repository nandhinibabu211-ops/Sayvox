import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessions, usageDaily, users } from "../../src/lib/db/schema";
import { createDbAdminReport, promptCost } from "../../src/modules/admin/routes";
import { startPostgres, type PgFixture } from "./helpers";

let pg: PgFixture;

beforeAll(async () => {
  pg = await startPostgres();
}, 120_000);

afterAll(async () => {
  await pg?.stop();
});

describe("admin usage report (Postgres)", () => {
  it("adds up each user's dictations, characters, tokens, minutes and cost", async () => {
    const db = pg.handle.db;
    const [a, b, idle] = await db
      .insert(users)
      .values([
        { email: "a@x.com", authProviderId: "a" },
        { email: "b@x.com", authProviderId: "b" },
        { email: "idle@x.com", authProviderId: "idle" },
      ])
      .returning({ id: users.id });
    const at = (iso: string) => new Date(iso);
    await db.insert(sessions).values([
      {
        userId: a!.id,
        startedAt: at("2026-12-01T09:00:00Z"),
        status: "completed",
        modelUsed: "google/gemini-3.6-flash",
        audioSeconds: "30.00",
        speechChars: 120,
        resultChars: 300,
        inputTokens: 1_000,
        outputTokens: 150,
        sttCostUsd: "0.00300",
        llmCostUsd: "0.00200",
      },
      {
        userId: a!.id,
        startedAt: at("2026-12-01T10:00:00Z"),
        status: "completed",
        audioSeconds: "6.00",
        speechChars: 20,
      },
      // Prefetched but never used, and one from before the range: not counted.
      { userId: a!.id, startedAt: at("2026-12-01T11:00:00Z"), status: "abandoned" },
      {
        userId: a!.id,
        startedAt: at("2026-10-01T10:00:00Z"),
        status: "completed",
        speechChars: 999,
      },
      {
        userId: b!.id,
        startedAt: at("2026-11-30T08:00:00Z"),
        status: "raw_fallback",
        audioSeconds: "12.00",
        speechChars: 40,
      },
      { userId: idle!.id, startedAt: at("2026-12-01T12:00:00Z"), status: "abandoned" },
    ]);
    await db.insert(usageDaily).values([
      { userId: a!.id, day: "2026-12-01", llmCostUsd: "0.00200", sttCostUsd: "0.00300" },
      { userId: a!.id, day: "2026-10-01", llmCostUsd: "1.00000" },
    ]);

    const { users: rows, daily } = await createDbAdminReport(db).usage(
      new Date("2026-11-01T00:00:00Z"),
    );

    expect(rows.map((r) => r.email)).toEqual(["a@x.com", "b@x.com"]);
    expect(rows[0]).toEqual({
      email: "a@x.com",
      plan: "Free trial",
      credits: 0,
      dictations: 2,
      aiRewrites: 1,
      speechChars: 140,
      resultChars: 300,
      inputTokens: 1_000,
      outputTokens: 150,
      audioMinutes: 0.6,
      costUsd: 0.005,
      lastActive: "2026-12-01T10:00:00.000Z",
    });
    expect(rows[1]).toMatchObject({ dictations: 1, aiRewrites: 0, speechChars: 40, costUsd: 0 });
    expect(daily).toEqual([
      {
        day: "2026-12-01",
        dictations: 2,
        activeUsers: 1,
        speechChars: 140,
        inputTokens: 1_000,
        outputTokens: 150,
      },
      {
        day: "2026-11-30",
        dictations: 1,
        activeUsers: 1,
        speechChars: 40,
        inputTokens: 0,
        outputTokens: 0,
      },
    ]);

    // Per prompt: finished dictations only, newest first, filtered by user.
    const report = createDbAdminReport(db);
    const since = new Date("2026-11-01T00:00:00Z");
    const all = await report.prompts(since, null, 1000);
    expect(all.count).toBe(3);
    expect(all.prompts.map((p) => p.at)).toEqual([
      "2026-12-01T10:00:00.000Z",
      "2026-12-01T09:00:00.000Z",
      "2026-11-30T08:00:00.000Z",
    ]);
    const mine = await report.prompts(since, "a@x.com", 1);
    expect(mine.count).toBe(2);
    expect(mine.prompts).toHaveLength(1);
    const [, rewritten] = (await report.prompts(since, "a@x.com", 10)).prompts;
    expect(rewritten).toMatchObject({
      model: "google/gemini-3.6-flash",
      audioSeconds: 30,
      inputTokens: 1_000,
      outputTokens: 150,
      sttCostUsd: 0.003,
      llmCostUsd: 0.002,
    });
    expect(promptCost(rewritten!, undefined).costUsd).toBe(0.005);
  });
});
