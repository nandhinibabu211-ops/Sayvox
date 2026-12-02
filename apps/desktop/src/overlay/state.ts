/**
 * Overlay states (front-end spec §3.2, T038). Pure data; the view renders whatever state
 * the pipeline reports.
 */
import type { Mode } from "@sayvox/shared";

export type OverlayState =
  | { kind: "hidden" }
  | { kind: "listening"; partial: string; mode?: Mode }
  | { kind: "transcribing"; partial: string; mode?: Mode }
  /** Streaming an AI rewrite (prompt / email mode, T054). */
  | { kind: "rewriting"; text: string; mode: Mode }
  /** Rewrite done, waiting for Enter (insert) / Esc (discard) (T071). */
  | { kind: "review"; text: string; mode: Mode; notice?: string }
  | { kind: "inserting"; text: string }
  /** `notice` set when the raw transcript was pasted because the rewrite failed (T055). */
  | { kind: "inserted"; text: string; notice?: string }
  /** Paste impossible (elevated target): keep the text so the user can copy it. */
  | { kind: "blocked"; text: string; copied?: boolean }
  | {
      kind: "error";
      message: string;
      action?: "openMicSettings" | "signIn" | "upgrade" | "update";
      /** Which microphone guide the action opens (Settings window). */
      micProblem?: "windows-off" | "no-device";
    };

/**
 * What the window should do for a state. After release the notch stays up with
 * "Processing…" until the text is in, then goes away; messages the user must see stay too.
 */
export function drawnFor(kind: OverlayState["kind"]): "hidden" | "listening" | "message" {
  switch (kind) {
    case "listening":
      return "listening";
    case "transcribing":
    case "rewriting":
    case "inserting":
    case "review":
    case "blocked":
    case "error":
      return "message";
    default:
      return "hidden";
  }
}

export const INSERTED_HIDE_MS = 800;
export const ERROR_HIDE_MS = 3_000;

/**
 * `message` is the server's own text where it's more specific (e.g. "Monthly limit
 * reached" vs "Daily limit reached"); it's an error envelope message, never user speech.
 */
export function errorFor(code: string, message?: string): Extract<OverlayState, { kind: "error" }> {
  switch (code) {
    case "permissionDenied":
      return {
        kind: "error",
        message: "Microphone access is off for apps in Windows settings.",
        action: "openMicSettings",
        micProblem: "windows-off",
      };
    case "noDevice":
      return {
        kind: "error",
        message: "No microphone found.",
        action: "openMicSettings",
        micProblem: "no-device",
      };
    case "deviceLost":
      return { kind: "error", message: "Microphone disconnected." };
    case "QUOTA_EXCEEDED":
      return {
        kind: "error",
        message: message ? `${message.replace(/\.$/, "")}.` : "Daily limit reached.",
        action: "upgrade",
      };
    case "SESSION_EXPIRED":
    case "UNAUTHENTICATED":
      return { kind: "error", message: "Sign in to Sayvox to dictate.", action: "signIn" };
    case "CLIENT_OUTDATED":
      return { kind: "error", message: "Update Sayvox to keep dictating.", action: "update" };
    case "KILL_SWITCH":
      return { kind: "error", message: "Sayvox is temporarily paused." };
    case "offline":
      return { kind: "error", message: "No internet connection." };
    default:
      return { kind: "error", message: "Couldn't transcribe. Try again." };
  }
}
