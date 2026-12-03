/** GET /v1/admin/prompts response (apps/api/src/modules/admin/routes.ts). */
export interface AdminPrompt {
  at: string;
  email: string;
  /** Speech-to-text part (US$). */
  speechCostUsd: number;
  /** AI rewrite part (US$); 0 when the text wasn't rewritten. */
  aiCostUsd: number;
  /** speechCostUsd + aiCostUsd. */
  costUsd: number;
  /** Worked out from audio and tokens at today's prices (older prompts). */
  estimated: boolean;
}

export interface AdminPrompts {
  /** Accounts that aren't deleted, with or without prompts. */
  totalUsers: number;
  /** Newest first. */
  prompts: AdminPrompt[];
  /** Rupees per US dollar; null when the API couldn't get a rate. */
  inrPerUsd: number | null;
}

export interface UserBreakdown {
  email: string;
  /** Oldest first, numbered from 1. */
  prompts: (AdminPrompt & { n: number })[];
  speechUsd: number;
  aiUsd: number;
  totalUsd: number;
}

const round5 = (n: number) => Math.round(n * 100_000) / 100_000;

/**
 * One entry per user who submitted prompts, most recently active first; each user's
 * prompts numbered 1, 2, 3... from their first one, with the sums of their costs.
 */
export function byUser(prompts: readonly AdminPrompt[]): UserBreakdown[] {
  const groups = new Map<string, AdminPrompt[]>();
  for (const p of prompts) {
    const list = groups.get(p.email);
    if (list) list.push(p);
    else groups.set(p.email, [p]);
  }
  return [...groups].map(([email, list]) => {
    const oldestFirst = [...list].reverse();
    const sum = (k: "speechCostUsd" | "aiCostUsd" | "costUsd") =>
      round5(oldestFirst.reduce((n, p) => n + p[k], 0));
    return {
      email,
      prompts: oldestFirst.map((p, i) => ({ ...p, n: i + 1 })),
      speechUsd: sum("speechCostUsd"),
      aiUsd: sum("aiCostUsd"),
      totalUsd: sum("costUsd"),
    };
  });
}

/** Exact to the stored precision: "$0.00128" (5 decimals under a dollar, else 2). */
export function formatUsd(usd: number): string {
  return `$${usd.toFixed(usd < 1 ? 5 : 2)}`;
}

/** Dollars in rupees: "₹0.1152" (4 decimals under ₹100, else 2), or "—" without a rate. */
export function formatInr(usd: number, inrPerUsd: number | null): string {
  if (inrPerUsd === null) return "—";
  const inr = usd * inrPerUsd;
  const digits = inr < 100 ? 4 : 2;
  return `₹${inr.toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}
