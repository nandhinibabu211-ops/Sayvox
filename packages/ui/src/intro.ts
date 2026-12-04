/**
 * "What is Sayvox?" introduction, shown above the sign-in in both the browser app
 * (apps/web /app) and the desktop app window, so a new user sees the same explanation in both.
 * Only the steps differ: the desktop app types into any app; the browser app copies.
 */
export type Platform = "web" | "desktop";

export interface IntroContent {
  title: string;
  lead: string;
  steps: string[];
  modes: { name: string; text: string }[];
}

export function introContent(platform: Platform): IntroContent {
  return {
    title: "What is Sayvox?",
    lead:
      "Sayvox turns your voice into clean text. Speak the way you talk; it removes fillers and " +
      "false starts, and can shape what you said into an AI prompt or an email.",
    steps:
      platform === "desktop"
        ? [
            "Hold Ctrl + Shift in any app: email, Slack, Word, your code editor, a browser.",
            "Speak. You see the words as you go.",
            "Let go. The text appears at your cursor.",
          ]
        : [
            "Hold the Talk button (or the Space bar).",
            "Speak. You see the words as you go.",
            "Let go. Your text appears; copy it anywhere.",
          ],
    modes: [
      { name: "Dictation", text: "Clean text of what you said." },
      { name: "Prompt", text: "A clear, structured prompt for ChatGPT, Claude or Cursor." },
      { name: "Email", text: "A tidy message in the right tone." },
    ],
  };
}

/** Fill `root` with the introduction. Built with DOM calls, no innerHTML. */
export function renderIntro(root: HTMLElement, platform: Platform): void {
  const c = introContent(platform);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const h2 = el("h2", c.title);
  h2.id = "intro-title";
  const steps = el("ol");
  steps.className = "intro-steps";
  for (const s of c.steps) steps.append(el("li", s));
  const modes = el("ul");
  modes.className = "intro-modes";
  for (const m of c.modes) {
    const li = el("li");
    li.append(el("strong", m.name), ` ${m.text}`);
    modes.append(li);
  }
  root.setAttribute("aria-labelledby", h2.id);
  root.replaceChildren(h2, el("p", c.lead), el("h3", "How it works"), steps, modes);
}
