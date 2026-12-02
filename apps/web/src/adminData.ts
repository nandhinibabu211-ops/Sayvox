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

export type SortKey =
  Exclude<keyof AdminUser, "inputTokens" | "outputTokens"> | "tokens" | "costInr";

const value = (u: AdminUser, key: SortKey): string | number =>
  key === "tokens"
    ? u.inputTokens + u.outputTokens
    : key === "costInr"
      ? u.costUsd
      : key === "lastActive"
        ? (u.lastActive ?? "")
        : u[key];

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
