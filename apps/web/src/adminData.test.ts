import { describe, expect, it } from "vitest";
import {
  costPerPrompt,
  formatInr,
  formatUsd,
  promptSummary,
  sortUsers,
  withRunningTotals,
  type AdminPrompt,
  type AdminPrompts,
  type AdminUser,
} from "./adminData";

const prompt = (at: string, costUsd: number): AdminPrompt => ({
  at,
  email: "a@x.com",
  mode: "prompt",
  model: null,
  audioSeconds: 10,
  inputTokens: 0,
  outputTokens: 0,
  speechCostUsd: costUsd,
  aiCostUsd: 0,
  costUsd,
  estimated: false,
});

describe("per-prompt breakdown", () => {
  // $0.2 at ₹100 = ₹20 a prompt.
  const list = [5, 4, 3, 2, 1].map((d) => prompt(`2026-12-0${d}T00:00:00Z`, 0.2));

  it("numbers prompts from the oldest and keeps a running total", () => {
    const rows = withRunningTotals(list);
    expect(rows.map((r) => r.n)).toEqual([5, 4, 3, 2, 1]);
    expect(rows.map((r) => r.runningUsd)).toEqual([1, 0.8, 0.6, 0.4, 0.2]);
    expect(formatInr(rows[4]!.runningUsd, 100)).toBe("₹20.00");
    expect(formatInr(rows[0]!.runningUsd, 100)).toBe("₹100.00");
  });

  it("sums it up: prompts x average = total", () => {
    const d: AdminPrompts = {
      days: 30,
      since: "",
      email: null,
      prompts: list,
      count: 5,
      totalUsd: 1,
      inrPerUsd: 100,
      rateDate: "2026-12-01",
    };
    expect(promptSummary(d)).toBe("5 prompts × ₹20.00 average = ₹100.00 ($1.00).");
    expect(promptSummary({ ...d, prompts: list.slice(0, 1), totalUsd: 0.2, count: 9 })).toBe(
      "1 prompt × ₹20.00 average = ₹20.00 ($0.2000). Showing the latest 1 of 9.",
    );
    expect(promptSummary({ ...d, prompts: [] })).toBe("No prompts in this period.");
  });
});

describe("cost formatting", () => {
  it("shows dollars and rupees", () => {
    expect(formatUsd(0.0124)).toBe("$0.0124");
    expect(formatUsd(12.5)).toBe("$12.50");
    expect(formatInr(0.0124, 92.5)).toBe("₹1.15");
    expect(formatInr(1000, 92.5)).toBe("₹92,500.00");
    expect(formatInr(1, null)).toBe("—");
    expect(formatUsd(null)).toBe("—");
    expect(formatInr(null, 92.5)).toBe("—");
  });

  it("averages cost per prompt", () => {
    expect(costPerPrompt(0.5, 50)).toBe(0.01);
    expect(costPerPrompt(0.5, 0)).toBeNull();
    expect(formatUsd(costPerPrompt(0.5, 50))).toBe("$0.0100");
    expect(formatInr(costPerPrompt(0.5, 50), 92.5)).toBe("₹0.93");
  });

  it("sorts by cost per prompt, users without prompts last", () => {
    const list = [
      u("a@x.com", { costUsd: 1, dictations: 10 }),
      u("b@x.com", { costUsd: 1, dictations: 50 }),
      u("c@x.com", { costUsd: 0, dictations: 0 }),
    ];
    expect(sortUsers(list, "perPromptUsd", -1).map((x) => x.email)).toEqual([
      "a@x.com",
      "b@x.com",
      "c@x.com",
    ]);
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
