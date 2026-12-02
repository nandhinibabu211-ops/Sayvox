/** GET /v1/admin/usage response (apps/api/src/modules/admin/routes.ts). */
export interface AdminUser {
  email: string;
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
  totals: Omit<AdminUser, "email" | "lastActive"> & { users: number };
  users: AdminUser[];
  daily: {
    day: string;
    dictations: number;
    activeUsers: number;
    speechChars: number;
    inputTokens: number;
    outputTokens: number;
  }[];
}

export type SortKey = Exclude<keyof AdminUser, "inputTokens" | "outputTokens"> | "tokens";

const value = (u: AdminUser, key: SortKey): string | number =>
  key === "tokens"
    ? u.inputTokens + u.outputTokens
    : key === "lastActive"
      ? (u.lastActive ?? "")
      : u[key];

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
