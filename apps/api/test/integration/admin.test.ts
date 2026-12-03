import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessions, users } from "../../src/lib/db/schema";
import { createDbAdminReport, promptCost } from "../../src/modules/admin/routes";
import { startPostgres, type PgFixture } from "./helpers";

let pg: PgFixture;

beforeAll(async () => {
  pg = await startPostgres();
}, 120_000);

afterAll(async () => {
  await pg?.stop();
});

describe("admin prompt report (Postgres)", () => {
  it("lists finished dictations newest first, and counts users", async () => {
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
      // Prefetched but never used: not a prompt.
      { userId: a!.id, startedAt: at("2026-12-01T11:00:00Z"), status: "abandoned" },
      {
        userId: b!.id,
        startedAt: at("2026-11-30T08:00:00Z"),
        status: "raw_fallback",
        audioSeconds: "12.00",
        speechChars: 40,
      },
      { userId: idle!.id, startedAt: at("2026-12-01T12:00:00Z"), status: "abandoned" },
    ]);
    const report = createDbAdminReport(db);
    const all = await report.prompts();
    expect(all.map((p) => [p.email, p.at])).toEqual([
      ["a@x.com", "2026-12-01T10:00:00.000Z"],
      ["a@x.com", "2026-12-01T09:00:00.000Z"],
      ["b@x.com", "2026-11-30T08:00:00.000Z"],
    ]);
    // Every account counts, with or without prompts.
    expect(await report.userCount()).toBe(3);
    const rewritten = all[1];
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
