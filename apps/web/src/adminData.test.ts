import { describe, expect, it } from "vitest";
import { byUser, formatInr, formatUsd, type AdminPrompt } from "./adminData";

const p = (email: string, at: string, costUsd: number, estimated = false): AdminPrompt => ({
  email,
  at,
  costUsd,
  estimated,
});

describe("byUser", () => {
  // Newest first, as the API sends them.
  const prompts = [
    p("b@x.com", "2026-12-03T10:00:00Z", 0.002),
    p("a@x.com", "2026-12-02T10:00:00Z", 0.001),
    p("b@x.com", "2026-12-01T10:00:00Z", 0.003),
    p("b@x.com", "2026-11-30T10:00:00Z", 0.0001, true),
  ];

  it("groups each user's prompts, numbered from their first, with a total", () => {
    const users = byUser(prompts);
    expect(users.map((u) => u.email)).toEqual(["b@x.com", "a@x.com"]);
    expect(users[0]!.prompts.map((x) => [x.n, x.at, x.costUsd])).toEqual([
      [1, "2026-11-30T10:00:00Z", 0.0001],
      [2, "2026-12-01T10:00:00Z", 0.003],
      [3, "2026-12-03T10:00:00Z", 0.002],
    ]);
    expect(users[0]!.prompts[0]!.estimated).toBe(true);
    expect(users[0]!.totalUsd).toBe(0.0051);
    expect(users[1]).toMatchObject({ totalUsd: 0.001, prompts: [{ n: 1 }] });
  });

  it("is empty without prompts", () => {
    expect(byUser([])).toEqual([]);
  });
});

describe("cost formatting", () => {
  it("shows dollars and rupees", () => {
    expect(formatUsd(0.0124)).toBe("$0.0124");
    expect(formatUsd(12.5)).toBe("$12.50");
    expect(formatInr(0.0124, 92.5)).toBe("₹1.15");
    expect(formatInr(1000, 92.5)).toBe("₹92,500.00");
    expect(formatInr(1, null)).toBe("—");
  });
});
