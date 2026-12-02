import { ClientConfig } from "@sayvox/shared";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { API_BASE_URL, CLIENT_VERSION, installId } from "../services/runtime";
import type { ClientConfigWatcher } from "./clientConfig";
import { UpdateController, type CheckResult } from "./updater";

/** Public endpoint: no sign-in needed, so signed-out and outdated clients still learn. */
export async function fetchClientConfig(): Promise<ClientConfig> {
  const res = await fetch(`${API_BASE_URL}/v1/client-config`, {
    headers: { "x-client-version": CLIENT_VERSION, "x-install-id": installId() },
  });
  if (!res.ok) throw new Error(`client-config HTTP ${res.status}`);
  return ClientConfig.parse(await res.json());
}

export const rustUpdater = {
  check: () => invoke<CheckResult>("update_check"),
  download: () => invoke<void>("update_download"),
  install: () => invoke<void>("update_install"),
};

/** Events between the overlay (which checks) and the Sayvox window (which asks). */
export const UPDATE_READY = "update://ready";
export const UPDATE_QUERY = "update://query";
export const UPDATE_LATER = "update://later";

/**
 * Overlay window only (it lives for the whole session): check/download on each config,
 * and when an update is downloaded and Sayvox is idle, bring up the Sayvox window with the
 * "Update available" popup (`showWindow`). The click installs from that window.
 */
export function startUpdates(
  watcher: ClientConfigWatcher,
  idleMs: () => number,
  showWindow: () => Promise<void>,
): UpdateController {
  const c = new UpdateController({ ...rustUpdater, idleMs });
  watcher.subscribe((cfg) => void c.onConfig(cfg));
  if (watcher.current) void c.onConfig(watcher.current);
  const ask = (version: string) =>
    showWindow()
      .then(() => emitTo("main", UPDATE_READY, { version }))
      .catch(() => {});
  setInterval(() => {
    const version = c.promptFor();
    if (version) void ask(version);
  }, 5_000);
  // The Sayvox window asks on load (it may have been reloaded); answer without popping up.
  void listen(UPDATE_QUERY, () => {
    const version = c.readyVersion;
    if (version) void emitTo("main", UPDATE_READY, { version, quiet: true });
  });
  void listen(UPDATE_LATER, () => c.snooze());
  return c;
}
