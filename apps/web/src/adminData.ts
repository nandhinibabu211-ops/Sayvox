/** GET /v1/admin/usage response (apps/api/src/modules/admin/routes.ts). */
export interface AdminUser {
  email: string;
  plan: string;
  credits: number;
  dictations: number;
  aiRewrites: number;
  speechChars: number;
  resultChars: number;
  inputTokens: number;
  outputTokens: number;
  audioMinutes: number;
  costUsd: number;
  lastActive: string | null;
}

export interface AdminUsage {
  days: number;
  since: string;
  totals: Omit<AdminUser, "email" | "plan" | "credits" | "lastActive"> & { users: number };
  users: AdminUser[];
  daily: {
    day: string;
    dictations: number;
    activeUsers: number;
    speechChars: number;
    inputTokens: number;
    outputTokens: number;
  }[];
  /** Rupees per US dollar; null when the API couldn't get a rate. */
  inrPerUsd: number | null;
  rateDate: string | null;
}

/** GET /v1/admin/prompts: one finished dictation and what it cost us. */
export interface AdminPrompt {
  at: string;
  email: string;
  mode: string | null;
  model: string | null;
  audioSeconds: number;
  inputTokens: number;
  outputTokens: number;
  speechCostUsd: number;
  aiCostUsd: number;
  costUsd: number;
  /** Worked out from audio and tokens at today's prices (older prompts). */
  estimated: boolean;
}

export interface AdminPrompts {
  days: number;
  since: string;
  email: string | null;
  /** Newest first. */
  prompts: AdminPrompt[];
  count: number;
  totalUsd: number;
  inrPerUsd: number | null;
  rateDate: string | null;
}

export type NumberedPrompt = AdminPrompt & { n: number; runningUsd: number };

/**
 * Numbers prompts from the oldest (1, 2, 3...) and adds a running total, so the admin reads
 * "prompt 1 cost X; prompts 1 to 5 cost Y". Keeps the input's newest-first order.
 */
export function withRunningTotals(prompts: readonly AdminPrompt[]): NumberedPrompt[] {
  let sum = 0;
  return [...prompts]
    .reverse()
    .map((p, i) => {
      sum += p.costUsd;
      return { ...p, n: i + 1, runningUsd: Math.round(sum * 100_000) / 100_000 };
    })
    .reverse();
}

/** "5 prompts x ₹20.00 average = ₹100.00 ($1.0800)" for the listed prompts. */
export function promptSummary(d: AdminPrompts): string {
  const n = d.prompts.length;
  if (n === 0) return "No prompts in this period.";
  const avg = d.totalUsd / n;
  const noun = n === 1 ? "prompt" : "prompts";
  const inr = d.inrPerUsd === null ? "" : ` = ${formatInr(d.totalUsd, d.inrPerUsd)}`;
  const each = d.inrPerUsd === null ? formatUsd(avg) : formatInr(avg, d.inrPerUsd);
  const more =
    d.count > n
      ? ` Showing the latest ${n.toLocaleString("en-IN")} of ${d.count.toLocaleString("en-IN")}.`
      : "";
  return `${n.toLocaleString("en-IN")} ${noun} × ${each} average${inr} (${formatUsd(d.totalUsd)}).${more}`;
}

export type SortKey =
  | Exclude<keyof AdminUser, "inputTokens" | "outputTokens">
  | "tokens"
  | "costInr"
  | "perPromptUsd"
  | "perPromptInr";

/** Average cost of one prompt (dictation) in US$, or null without prompts. */
export function costPerPrompt(costUsd: number, prompts: number): number | null {
  return prompts > 0 ? costUsd / prompts : null;
}

const value = (u: AdminUser, key: SortKey): string | number => {
  switch (key) {
    case "tokens":
      return u.inputTokens + u.outputTokens;
    case "costInr":
      return u.costUsd;
    case "perPromptUsd":
    case "perPromptInr":
      return costPerPrompt(u.costUsd, u.dictations) ?? -1;
    case "lastActive":
      return u.lastActive ?? "";
    default:
      return u[key];
  }
};

/** "$0.0124" (4 decimals under a dollar, else 2); "—" for no value. */
export function formatUsd(usd: number | null): string {
  if (usd === null) return "—";
  return `$${usd.toFixed(usd < 1 ? 4 : 2)}`;
}

/** Dollars in rupees, "₹1.15" (2 decimals), or "—" without a rate or value. */
export function formatInr(usd: number | null, inrPerUsd: number | null): string {
  if (inrPerUsd === null || usd === null) return "—";
  return `₹${(usd * inrPerUsd).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** A sorted copy; ties fall back to the email so the order is stable. */
export function sortUsers(users: readonly AdminUser[], key: SortKey, dir: 1 | -1): AdminUser[] {
  return [...users].sort((a, b) => {
    const x = value(a, key);
    const y = value(b, key);
    const c =
      typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return c * dir || a.email.localeCompare(b.email);
  });
}
