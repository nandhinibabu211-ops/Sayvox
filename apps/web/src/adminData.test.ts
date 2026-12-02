import { describe, expect, it } from "vitest";
import { formatInr, formatUsd, sortUsers, type AdminUser } from "./adminData";

describe("cost formatting", () => {
  it("shows dollars and rupees", () => {
    expect(formatUsd(0.0124)).toBe("$0.0124");
    expect(formatUsd(12.5)).toBe("$12.50");
    expect(formatInr(0.0124, 92.5)).toBe("₹1.15");
    expect(formatInr(1000, 92.5)).toBe("₹92,500.00");
    expect(formatInr(1, null)).toBe("—");
  });
});

const u = (email: string, over: Partial<AdminUser> = {}): AdminUser => ({
  email,
  plan: "Free trial",
  credits: 0,
  dictations: 0,
  aiRewrites: 0,
  speechChars: 0,
  resultChars: 0,
  inputTokens: 0,
  outputTokens: 0,
  audioMinutes: 0,
  costUsd: 0,
  lastActive: null,
  ...over,
});

describe("sortUsers", () => {
  const users = [
    u("b@x.com", { dictations: 5, inputTokens: 10, outputTokens: 1 }),
    u("a@x.com", { dictations: 5, inputTokens: 100, lastActive: "2026-12-01T00:00:00Z" }),
    u("c@x.com", { dictations: 9 }),
  ];

  it("sorts by a number, ties by email", () => {
    expect(sortUsers(users, "dictations", -1).map((x) => x.email)).toEqual([
      "c@x.com",
      "a@x.com",
      "b@x.com",
    ]);
  });

  it("sorts tokens as input plus output, and text columns alphabetically", () => {
    expect(sortUsers(users, "tokens", -1)[0]!.email).toBe("a@x.com");
    expect(sortUsers(users, "email", 1).map((x) => x.email)).toEqual([
      "a@x.com",
      "b@x.com",
      "c@x.com",
    ]);
    expect(sortUsers(users, "lastActive", -1)[0]!.email).toBe("a@x.com");
  });

  it("leaves the input untouched", () => {
    sortUsers(users, "email", 1);
    expect(users[0]!.email).toBe("b@x.com");
  });
});
