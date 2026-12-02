import { emitTo, listen } from "@tauri-apps/api/event";
import { rustUpdater, UPDATE_LATER, UPDATE_QUERY, UPDATE_READY } from "./runtime";

/**
 * Settings window side of auto-updates (owner, 2026-12-02): when the overlay has downloaded
 * a new version it shows this window and sends `update://ready`; we ask "Update available"
 * with Update / Later. Update installs the already-downloaded, signature-checked package;
 * Sayvox quits, the installer runs (passive) and starts the new version.
 */
export function mountUpdatePopup(): void {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const popup = $<HTMLDivElement>("update-popup");
  const text = $<HTMLParagraphElement>("update-text");
  const now = $<HTMLButtonElement>("update-now");
  const later = $<HTMLButtonElement>("update-later");
  const status = $<HTMLParagraphElement>("update-status");

  const show = (version: string) => {
    // The forced "Update required" panel wins; it has its own Update button.
    if (!$<HTMLDivElement>("gate").hidden) return;
    text.textContent = `Sayvox ${version} is ready with the latest changes. Update now? Sayvox restarts in a few seconds; your settings are kept.`;
    status.textContent = "";
    now.disabled = false;
    popup.hidden = false;
    now.focus();
  };

  void listen<{ version: string; quiet?: boolean }>(UPDATE_READY, (e) => {
    if (e.payload.quiet && popup.hidden) return;
    show(e.payload.version);
  });

  now.addEventListener("click", async () => {
    now.disabled = true;
    status.textContent = "Installing the update. Sayvox will restart…";
    try {
      await rustUpdater.install(); // quits the app on success
    } catch {
      status.textContent = "Couldn't install the update. Check your connection and try again.";
      now.disabled = false;
    }
  });

  later.addEventListener("click", () => {
    popup.hidden = true;
    void emitTo("overlay", UPDATE_LATER, {}).catch(() => {});
  });

  popup.addEventListener("keydown", (e) => {
    if (e.key === "Escape") later.click();
  });

  // Ask whether an update is already waiting (e.g. this window reloaded).
  void emitTo("overlay", UPDATE_QUERY, {}).catch(() => {});
}
