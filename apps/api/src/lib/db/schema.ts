import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Canonical model: specs/001-voice-to-prompt-mvp/data-model.md.
 * Privacy rule (Constitution I): no table stores transcript, partial, rewrite or thread text.
 * test/unit/schema-privacy.test.ts fails the build if such a column appears.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const userStatus = pgEnum("user_status", ["active", "suspended", "deleted"]);
export const presetEnum = pgEnum("preset", ["fastest", "balanced", "cheapest"]);
export const modeEnum = pgEnum("mode", ["dictation", "prompt", "email", "translate"]);
export const insertModeEnum = pgEnum("insert_mode", ["auto", "review"]);
export const sessionStatus = pgEnum("session_status", [
  "started",
  "completed",
  "raw_fallback",
  "failed",
  "abandoned",
]);
export const subscriptionStatus = pgEnum("subscription_status", [
  "active",
  "past_due",
  "cancelled",
  "incomplete",
  /** Razorpay `halted`: retries exhausted; not entitled, but can still be reactivated. */
  "halted",
]);

export const creditPurchaseStatus = pgEnum("credit_purchase_status", [
  "created",
  "paid",
  "expired",
  "cancelled",
]);

export const plans = pgTable("plans", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Dictations a month on this plan; null = no prompt limit (audio caps still apply). */
  monthlyPrompts: integer("monthly_prompts"),
  /** One-time dictations for a trial plan (counted over the account's lifetime); null = none. */
  trialPrompts: integer("trial_prompts"),
  monthlyAudioMinutes: integer("monthly_audio_minutes").notNull(),
  dailyCapMinutes: integer("daily_cap_minutes").notNull(),
  allowedPresets: presetEnum("allowed_presets").array().notNull(),
  dictionaryLimit: integer("dictionary_limit").notNull(),
  priceCents: integer("price_cents").notNull(),
  currency: char("currency", { length: 3 }).notNull(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Contact only, not an identity: users are keyed by auth_provider_id (Identity Platform uid). */
  email: text("email").notNull(),
  authProviderId: text("auth_provider_id").notNull().unique(),
  planId: text("plan_id")
    .notNull()
    .default("free")
    .references(() => plans.id),
  status: userStatus("status").notNull().default("active"),
  region: text("region"),
  consentedAt: ts("consented_at"),
  termsVersion: text("terms_version"),
  /** Pay-as-you-go prompts bought and not yet used (one per dictation beyond the plan). */
  promptCredits: integer("prompt_credits").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const subscriptions = pgTable(
  "subscriptions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("razorpay"),
    providerSubId: text("provider_sub_id").notNull().unique(),
    status: subscriptionStatus("status").notNull(),
    currentPeriodEnd: ts("current_period_end"),
    /** Sayvox plan this subscription grants (from the Razorpay plan id, ADR-003). */
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id),
    /** User asked to cancel; the plan stays until `currentPeriodEnd`. */
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    /** `created_at` of the newest webhook applied; older, out-of-order events are ignored. */
    lastEventAt: ts("last_event_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.providerSubId] })],
);

export const settings = pgTable(
  "settings",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    preset: presetEnum("preset").notNull().default("balanced"),
    defaultMode: modeEnum("default_mode").notNull().default("dictation"),
    appModeOverrides: jsonb("app_mode_overrides")
      .$type<Record<string, "dictation" | "prompt" | "email" | "translate">>()
      .notNull()
      .default({}),
    insertMode: insertModeEnum("insert_mode").notNull().default("auto"),
    languageHint: text("language_hint"),
    hotkey: text("hotkey").notNull().default("Ctrl+Shift"),
    /** Hold to dictate into English; null = off. Must differ from `hotkey` (shared schema). */
    translateHotkey: text("translate_hotkey").default("Ctrl+Alt"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  // The ≤ 100 overrides cap is enforced by the shared Zod `Settings` schema (Postgres CHECK
  // constraints can't count jsonb keys without a subquery).
  (t) => [
    check("settings_overrides_is_object", sql`jsonb_typeof(${t.appModeOverrides}) = 'object'`),
  ],
);

export const dictionaryTerms = pgTable(
  "dictionary_terms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("dictionary_terms_user_idx").on(t.userId),
    uniqueIndex("dictionary_terms_user_term_uq").on(t.userId, sql`lower(${t.term})`),
    check("dictionary_terms_len", sql`char_length(${t.term}) BETWEEN 1 AND 64`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: ts("started_at").notNull().defaultNow(),
    endedAt: ts("ended_at"),
    mode: modeEnum("mode"),
    targetApp: text("target_app"),
    audioSeconds: numeric("audio_seconds", { precision: 8, scale: 2 }),
    modelUsed: text("model_used"),
    fallbackUsed: boolean("fallback_used").notNull().default(false),
    /** Keyterms were sent to Scribe (adds ~$0.08/h to STT cost). */
    keytermsUsed: boolean("keyterms_used").notNull().default(false),
    /** Session cap given to the client and to ElevenLabs for this session. */
    maxSessionSeconds: integer("max_session_seconds").notNull().default(300),
    /** How many characters the speech-to-text model wrote (a count only, never the text). */
    speechChars: integer("speech_chars"),
    /** How many characters the AI rewrite produced (a count only). */
    resultChars: integer("result_chars"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    /** What this dictation's speech-to-text cost us (US$). Null on rows from before 0008. */
    sttCostUsd: numeric("stt_cost_usd", { precision: 10, scale: 5 }),
    /** What this dictation's AI rewrite cost us (US$, tokens x model price). Null before 0008. */
    llmCostUsd: numeric("llm_cost_usd", { precision: 10, scale: 5 }),
    ttftMs: integer("ttft_ms"),
    totalMs: integer("total_ms"),
    sttCommitMs: integer("stt_commit_ms"),
    releaseToInsertMs: integer("release_to_insert_ms"),
    /** When the /v1/stream proxy charged this session's metered audio (once). */
    meteredAt: ts("metered_at"),
    status: sessionStatus("status").notNull().default("started"),
    /** What pays for this dictation: "plan", "credit" (one pay-as-you-go prompt) or "owner". */
    paidWith: text("paid_with"),
    clientVersion: text("client_version"),
    region: text("region"),
  },
  (t) => [
    index("sessions_user_started_idx").on(t.userId, t.startedAt.desc()),
    index("sessions_started_sweep_idx")
      .on(t.startedAt)
      .where(sql`${t.status} = 'started'`),
  ],
);

export const usageDaily = pgTable(
  "usage_daily",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    audioSeconds: numeric("audio_seconds", { precision: 10, scale: 2 }).notNull().default("0"),
    requests: integer("requests").notNull().default(0),
    llmCostUsd: numeric("llm_cost_usd", { precision: 10, scale: 5 }).notNull().default("0"),
    sttCostUsd: numeric("stt_cost_usd", { precision: 10, scale: 5 }).notNull().default("0"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

export const billingEvents = pgTable(
  "billing_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    receivedAt: ts("received_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventId] })],
);

/** Pay-as-you-go top-ups bought through a Razorpay payment link (amounts and counts only). */
export const creditPurchases = pgTable(
  "credit_purchases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("razorpay"),
    /** Razorpay payment link id (plink_...). */
    providerLinkId: text("provider_link_id").notNull().unique(),
    prompts: integer("prompts").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    status: creditPurchaseStatus("status").notNull().default("created"),
    createdAt: ts("created_at").notNull().defaultNow(),
    paidAt: ts("paid_at"),
  },
  (t) => [index("credit_purchases_user_idx").on(t.userId)],
);

export const supportType = pgEnum("support_type", ["problem", "feature"]);
export const supportStatus = pgEnum("support_status", ["new", "seen", "done"]);

/**
 * Problem reports and feature ideas sent from the app's Support screen. `message` is what
 * the user typed into that form for us to read (never dictated text); the device fields are
 * the ones the form shows before sending. Deleted with the account (cascade).
 */
export const supportMessages = pgTable(
  "support_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: supportType("type").notNull(),
    message: text("message").notNull(),
    appVersion: text("app_version").notNull(),
    platform: text("platform").notNull(),
    osVersion: text("os_version"),
    device: text("device"),
    lastProblem: text("last_problem"),
    status: supportStatus("status").notNull().default("new"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("support_messages_created_idx").on(t.createdAt),
    index("support_messages_user_idx").on(t.userId),
  ],
);

export const schema = {
  plans,
  users,
  subscriptions,
  settings,
  dictionaryTerms,
  sessions,
  usageDaily,
  billingEvents,
  creditPurchases,
  supportMessages,
};
