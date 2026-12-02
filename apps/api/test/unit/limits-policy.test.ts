import { describe, expect, it } from "vitest";
import {
  capKeyterms,
  decideAccess,
  decideQuota,
  MAX_SESSION_SECONDS,
  sttCostUsd,
} from "../../src/modules/limits/policy";

const FREE = { dailyCapMinutes: 10, monthlyAudioMinutes: 120 };
const AT = new Date("2026-11-25T18:30:00Z");

describe("decideQuota", () => {
  it("allows a full-length session with plenty left", () => {
    expect(decideQuota(FREE, { day: 0, month: 0 }, AT)).toEqual({
      ok: true,
      maxSessionSeconds: MAX_SESSION_SECONDS,
    });
  });

  it("caps the session at what's left today", () => {
    expect(decideQuota(FREE, { day: 600 - 42.5, month: 1_000 }, AT)).toEqual({
      ok: true,
      maxSessionSeconds: 42,
    });
  });

  it("refuses at the daily cap with a reset at the next UTC midnight", () => {
    expect(decideQuota(FREE, { day: 600, month: 600 }, AT)).toEqual({
      ok: false,
      scope: "day",
      resetAt: new Date("2026-11-26T00:00:00Z"),
    });
  });

  it("monthly cap wins over daily, resetting on the 1st", () => {
    expect(decideQuota(FREE, { day: 0, month: 7_200 }, AT)).toEqual({
      ok: false,
      scope: "month",
      resetAt: new Date("2026-12-01T00:00:00Z"),
    });
  });

  it("treats under one second left as exhausted", () => {
    expect(decideQuota(FREE, { day: 599.5, month: 0 }, AT).ok).toBe(false);
  });
});

describe("capKeyterms", () => {
  it("keeps at most 100 terms", () => {
    const terms = Array.from({ length: 150 }, (_, i) => `t${i}`);
    expect(capKeyterms(terms)).toHaveLength(100);
    expect(capKeyterms(terms)[0]).toBe("t0");
  });

  it("keeps the total under 1 000 characters, skipping terms that don't fit", () => {
    const terms = ["x".repeat(600), "y".repeat(500), "z".repeat(300), "Zoho"];
    const out = capKeyterms(terms);
    expect(out).toEqual(["x".repeat(600), "z".repeat(300), "Zoho"]);
    expect(out.join("").length).toBeLessThanOrEqual(1_000);
  });
});

describe("sttCostUsd", () => {
  it("charges $0.22/h, plus $0.08/h with keyterms", () => {
    expect(sttCostUsd(3600, false)).toBe(0.22);
    expect(sttCostUsd(3600, true)).toBe(0.3);
    expect(sttCostUsd(18, false)).toBe(0.0011);
  });
});

describe("decideAccess (plans and pay-as-you-go credits)", () => {
  const at = new Date("2026-12-15T10:00:00Z");
  const minutes = { dailyCapMinutes: 60, monthlyAudioMinutes: 600 };
  const trial = { ...minutes, monthlyPrompts: null, trialPrompts: 50 };
  const basic = { ...minutes, monthlyPrompts: 500, trialPrompts: null };
  const unlimited = { ...minutes, monthlyPrompts: null, trialPrompts: null };
  const base = {
    usedSeconds: { day: 0, month: 0 },
    usedPrompts: { month: 0, lifetime: 0 },
    credits: 0,
    at,
    billingAvailable: true,
    isOwner: false,
  };

  it("pays with the plan while prompts are left", () => {
    expect(
      decideAccess({ ...base, plan: basic, usedPrompts: { month: 499, lifetime: 900 } }),
    ).toMatchObject({ ok: true, paidWith: "plan" });
    expect(
      decideAccess({ ...base, plan: unlimited, usedPrompts: { month: 9999, lifetime: 9999 } }),
    ).toMatchObject({ ok: true, paidWith: "plan" });
  });

  it("ends the free trial after 50 prompts in the account's life", () => {
    expect(decideAccess({ ...base, plan: trial, usedPrompts: { month: 0, lifetime: 50 } })).toEqual(
      { ok: false, reason: "trial_used", resetAt: null },
    );
  });

  it("stops Basic at 500 a month until next month", () => {
    expect(
      decideAccess({ ...base, plan: basic, usedPrompts: { month: 500, lifetime: 500 } }),
    ).toEqual({
      ok: false,
      reason: "month_prompts",
      resetAt: new Date("2027-01-01T00:00:00Z"),
    });
  });

  it("uses a credit once the plan runs out, with the full session length", () => {
    expect(
      decideAccess({ ...base, plan: trial, credits: 3, usedPrompts: { month: 0, lifetime: 50 } }),
    ).toEqual({ ok: true, paidWith: "credit", maxSessionSeconds: MAX_SESSION_SECONDS });
    // Audio fair-use reached on the plan: credits still work.
    expect(
      decideAccess({ ...base, plan: basic, credits: 1, usedSeconds: { day: 3600, month: 3600 } }),
    ).toMatchObject({ ok: true, paidWith: "credit" });
  });

  it("keeps the audio cap when prompts are left and there are no credits", () => {
    expect(
      decideAccess({ ...base, plan: unlimited, usedSeconds: { day: 3600, month: 3600 } }),
    ).toMatchObject({ ok: false, reason: "day" });
  });

  it("doesn't limit prompts for owners or before payments are set up", () => {
    const used = { month: 0, lifetime: 999 };
    expect(decideAccess({ ...base, plan: trial, usedPrompts: used, isOwner: true })).toMatchObject({
      ok: true,
      paidWith: "owner",
    });
    expect(
      decideAccess({ ...base, plan: trial, usedPrompts: used, billingAvailable: false }),
    ).toMatchObject({ ok: true, paidWith: "owner" });
    expect(
      decideAccess({
        ...base,
        plan: trial,
        isOwner: true,
        usedSeconds: { day: 3600, month: 3600 },
      }),
    ).toMatchObject({ ok: false, reason: "day" });
  });
});
