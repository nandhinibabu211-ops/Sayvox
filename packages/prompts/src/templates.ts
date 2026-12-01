import { readFileSync } from "node:fs";

/**
 * System prompts (Story 3.1, T046/T047). The text lives in `templates/*.md` so prompt
 * changes are reviewed as prose and gated by the eval set (Constitution V).
 * Each template is the mode text followed by the shared rules: a fixed string with no
 * interpolation, sent first in every request so providers can cache it.
 *
 * Server-side only (reads files with node:fs); the desktop app never imports this.
 */

export type TemplateId = "dictation" | "prompt" | "email" | "chat" | "translate" | "smart";

function load(name: string): string {
  return readFileSync(new URL(`./templates/${name}.md`, import.meta.url), "utf8")
    .replace(/\r\n/g, "\n")
    .trim();
}

const SHARED_RULES = load("shared-rules");
/** The modes that write in the language spoken; the others choose the language themselves. */
const KEEP_LANGUAGE = load("keep-language");
const keep = (name: string) => `${load(name)}\n\n${SHARED_RULES}\n${KEEP_LANGUAGE}`;

export const templates: Readonly<Record<TemplateId, string>> = Object.freeze({
  dictation: keep("dictation"),
  prompt: `${load("prompt")}\n\n${SHARED_RULES}`,
  email: keep("email"),
  chat: keep("chat"),
  translate: `${load("translate")}\n\n${SHARED_RULES}`,
  /** Not a mode: what dictation uses for all but a few English words (needsSmartDictation). */
  smart: `${load("smart")}\n\n${SHARED_RULES}`,
});
