/** GET /v1/admin/prompts response (apps/api/src/modules/admin/routes.ts). */
export interface AdminPrompt {
  at: string;
  email: string;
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
  totalUsd: number;
}

/**
 * One entry per user who submitted prompts, most recently active first; each user's
 * prompts numbered 1, 2, 3... from their first one, with the sum of their costs.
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
    const total = oldestFirst.reduce((sum, p) => sum + p.costUsd, 0);
    return {
      email,
      prompts: oldestFirst.map((p, i) => ({ ...p, n: i + 1 })),
      totalUsd: Math.round(total * 100_000) / 100_000,
    };
  });
}

/** "$0.0124" (4 decimals under a dollar, else 2). */
export function formatUsd(usd: number): string {
  return `$${usd.toFixed(usd < 1 ? 4 : 2)}`;
}

/** Dollars in rupees, "₹1.15" (2 decimals), or "—" without a rate. */
export function formatInr(usd: number, inrPerUsd: number | null): string {
  if (inrPerUsd === null) return "—";
  return `₹${(usd * inrPerUsd).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
