import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app";
import { createLogger } from "../../src/lib/logger";
import type { AdminReport, AdminUserRow } from "../../src/modules/admin/routes";

const row = (email: string, over: Partial<AdminUserRow> = {}): AdminUserRow => ({
  email,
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

function makeApp(report: AdminReport, adminEmails = ["Owner@Example.com"]) {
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
    admin: { adminEmails, report, now: () => new Date("2026-12-02T00:00:00Z") },
  });
}

const get = (app: ReturnType<typeof makeApp>, who: string | null, query = "") =>
  app.inject({
    method: "GET",
    url: `/v1/admin/usage${query}`,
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
});
