import type { ClientConfig } from "@sayvox/shared";

/**
 * When to check, download and install updates (Story 5.3, T082). The signed download and
 * install happen in Rust (`src-tauri/src/updater.rs`); this decides timing:
 *
 * - Check only if this install is in the staged rollout (`inRollout`), or the version is
 *   below the minimum (`updateRequired`, everyone must update).
 * - Download in the background as soon as an update is found.
 * - Then ask (owner, 2026-12-02): an "Update available" popup in the Sayvox window, never
 *   while a dictation is running. Installing quits and restarts Sayvox, so it happens only
 *   when the user clicks Update; "Later" asks again after a few hours. A forced update
 *   uses the blocking "Update required" panel instead.
 */

export type CheckResult =
  { status: "notConfigured" } | { status: "upToDate" } | { status: "available"; version: string };

export type UpdateState =
  | { kind: "idle" }
  | { kind: "notConfigured" }
  | { kind: "downloading"; version: string }
  | { kind: "ready"; version: string }
  | { kind: "failed" };

export interface UpdaterDeps {
  check: () => Promise<CheckResult>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  /** Ms since the last dictation activity; Infinity if none yet. */
  idleMs: () => number;
  onState?: (s: UpdateState) => void;
}

/** Don't pop up right after a dictation: wait until Sayvox has been quiet this long. */
export const PROMPT_IDLE_MS = 30_000;
/** "Later" asks again after this long (or at the next start). */
export const SNOOZE_MS = 4 * 3600_000;

export class UpdateController {
  private state: UpdateState = { kind: "idle" };
  private running = false;
  private forced = false;
  private promptedVersion: string | null = null;
  private snoozedUntil = 0;

  constructor(private readonly deps: UpdaterDeps) {}

  get current(): UpdateState {
    return this.state;
  }

  private set(s: UpdateState): void {
    this.state = s;
    this.deps.onState?.(s);
  }

  /** Call with each fresh client config. */
  async onConfig(cfg: ClientConfig): Promise<void> {
    this.forced = cfg.updateRequired === true;
    if (!cfg.inRollout && !this.forced) return;
    if (this.running || this.state.kind === "notConfigured") return;
    this.running = true;
    try {
      const r = await this.deps.check();
      if (r.status === "notConfigured") return this.set({ kind: "notConfigured" });
      if (r.status === "upToDate") return this.set({ kind: "idle" });
      if (this.state.kind === "ready" && this.state.version === r.version) return;
      this.set({ kind: "downloading", version: r.version });
      await this.deps.download();
      this.set({ kind: "ready", version: r.version });
    } catch {
      this.set({ kind: "failed" });
    } finally {
      this.running = false;
    }
  }

  /**
   * Call often (every few seconds): the version to ask about now, or null. Asks once per
   * version, only when ready, not forced, not snoozed and Sayvox is idle.
   */
  promptFor(nowMs: number = Date.now()): string | null {
    if (this.state.kind !== "ready" || this.forced) return null;
    if (this.state.version === this.promptedVersion) return null;
    if (nowMs < this.snoozedUntil) return null;
    if (this.deps.idleMs() < PROMPT_IDLE_MS) return null;
    this.promptedVersion = this.state.version;
    return this.state.version;
  }

  /** The ready version, for a window that asks what's pending (e.g. after it reloads). */
  get readyVersion(): string | null {
    return this.state.kind === "ready" ? this.state.version : null;
  }

  /** "Later": ask again after SNOOZE_MS. */
  snooze(nowMs: number = Date.now()): void {
    this.snoozedUntil = nowMs + SNOOZE_MS;
    this.promptedVersion = null;
  }

  /** The user clicked Update: install (quits and restarts Sayvox on success). */
  async install(): Promise<void> {
    await this.deps.install();
  }
}
