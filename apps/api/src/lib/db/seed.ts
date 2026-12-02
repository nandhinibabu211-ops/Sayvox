import { sql } from "drizzle-orm";
import type { Db } from "./client";
import { plans } from "./schema";

/**
 * Plans (owner, 2026-12-02): a free trial of 50 prompts, Basic ₹500/month for 500 prompts,
 * Unlimited ₹999/month, and pay-as-you-go credits (₹1 a prompt, see CREDIT_PACK_* in env.ts)
 * on top of any plan. Audio minutes stay as a fair-use cap. Razorpay holds the real amount;
 * `price_cents` (paise for INR) is for display. `pro` is kept for old rows; it isn't sold.
 */
const ALL_PRESETS = ["fastest", "balanced", "cheapest"] as ("fastest" | "balanced" | "cheapest")[];

export const PLAN_SEED = [
  {
    id: "free",
    name: "Free trial",
    monthlyPrompts: null,
    trialPrompts: 50,
    monthlyAudioMinutes: 120,
    dailyCapMinutes: 10,
    allowedPresets: ["balanced", "cheapest"] as ("fastest" | "balanced" | "cheapest")[],
    dictionaryLimit: 25,
    priceCents: 0,
    currency: "INR",
  },
  {
    id: "basic",
    name: "Basic",
    monthlyPrompts: 500,
    trialPrompts: null,
    monthlyAudioMinutes: 600,
    dailyCapMinutes: 60,
    allowedPresets: ALL_PRESETS,
    dictionaryLimit: 200,
    priceCents: 50_000,
    currency: "INR",
  },
  {
    id: "unlimited",
    name: "Unlimited",
    monthlyPrompts: null,
    trialPrompts: null,
    monthlyAudioMinutes: 3_000,
    dailyCapMinutes: 180,
    allowedPresets: ALL_PRESETS,
    dictionaryLimit: 500,
    priceCents: 99_900,
    currency: "INR",
  },
  {
    id: "pro",
    name: "Pro",
    monthlyPrompts: null,
    trialPrompts: null,
    monthlyAudioMinutes: 900,
    dailyCapMinutes: 120,
    allowedPresets: ALL_PRESETS,
    dictionaryLimit: 500,
    priceCents: 0,
    currency: "INR",
  },
];

/** Idempotent: re-running updates limits in place. */
export async function seedPlans(db: Db): Promise<void> {
  await db
    .insert(plans)
    .values(PLAN_SEED)
    .onConflictDoUpdate({
      target: plans.id,
      set: {
        name: sql`excluded.name`,
        monthlyPrompts: sql`excluded.monthly_prompts`,
        trialPrompts: sql`excluded.trial_prompts`,
        monthlyAudioMinutes: sql`excluded.monthly_audio_minutes`,
        dailyCapMinutes: sql`excluded.daily_cap_minutes`,
        allowedPresets: sql`excluded.allowed_presets`,
        dictionaryLimit: sql`excluded.dictionary_limit`,
        priceCents: sql`excluded.price_cents`,
        currency: sql`excluded.currency`,
      },
    });
}
