/** GET /v1/admin/support response (apps/api/src/modules/support/routes.ts). */
export type SupportType = "problem" | "feature";
export type SupportStatus = "new" | "seen" | "done";

export interface SupportMessage {
  id: string;
  at: string;
  email: string;
  type: SupportType;
  status: SupportStatus;
  message: string;
  appVersion: string;
  platform: string;
  osVersion: string | null;
  device: string | null;
  lastProblem: string | null;
}

export interface SupportList {
  /** Newest first. */
  messages: SupportMessage[];
}

export const TYPE_LABEL: Record<SupportType, string> = {
  problem: "Problem",
  feature: "Feature idea",
};

export const STATUS_LABEL: Record<SupportStatus, string> = {
  new: "New",
  seen: "Seen",
  done: "Done",
};

/** "Sayvox 0.1.0 · android · Android 16 · vivo V2420": the details the user chose to send. */
export function detailLine(m: SupportMessage): string {
  const platform = m.platform.charAt(0).toUpperCase() + m.platform.slice(1);
  return [`Sayvox ${m.appVersion}`, platform, m.osVersion, m.device]
    .filter((p): p is string => Boolean(p))
    .join(" · ");
}

/** The query string for the filters; empty ones are left out. */
export function supportQuery(type: string, status: string): string {
  const q = new URLSearchParams();
  if (type) q.set("type", type);
  if (status) q.set("status", status);
  const s = q.toString();
  return s ? `?${s}` : "";
}

export const countNew = (messages: readonly SupportMessage[]): number =>
  messages.filter((m) => m.status === "new").length;
