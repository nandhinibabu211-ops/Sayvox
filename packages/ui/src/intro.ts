/**
 * "What is Sayvox?" introduction, shown above the sign-in in both the browser app
 * (apps/web /app) and the desktop app window, so a new user sees the same explanation in both.
 * It opens with a looping demo (hold → speak → clean text), then the steps and the modes.
 * Only the platform parts differ: the desktop app types into any app; the browser app copies.
 * Styles and animations: intro.css (no motion when the user prefers reduced motion).
 */
export type Platform = "web" | "desktop";

export interface IntroDemo {
  /** What the user holds: keys on desktop, the Talk button in the browser. */
  trigger: string[];
  /** What was said, in pieces; `filler` pieces are struck out by the cleanup. */
  spoken: { text: string; filler?: boolean }[];
  /** The clean text that lands. */
  result: string;
  /** Status under the demo, one per phase: listening, cleaning, done. */
  phases: [string, string, string];
}

export interface IntroContent {
  eyebrow: string;
  title: string;
  lead: string;
  demo: IntroDemo;
  steps: { title: string; text: string }[];
  modes: { name: string; text: string; before: string; after: string }[];
  facts: string[];
}

export function introContent(platform: Platform): IntroContent {
  const desktop = platform === "desktop";
  return {
    eyebrow: "Voice to text, cleaned up",
    title: "What is Sayvox?",
    lead:
      "Sayvox turns your voice into clean text. Speak the way you talk; it removes fillers and " +
      "false starts, and can shape what you said into an AI prompt or an email.",
    demo: {
      trigger: desktop ? ["Ctrl", "Shift"] : ["Hold to talk"],
      spoken: [
        { text: "um, so", filler: true },
        { text: " let's meet" },
        { text: " Thursday, no wait,", filler: true },
        { text: " Friday at 4" },
      ],
      result: "Let's meet Friday at 4.",
      phases: ["Listening…", "Cleaning up…", desktop ? "Typed at your cursor" : "Ready to copy"],
    },
    steps: desktop
      ? [
          { title: "Hold", text: "Hold Ctrl + Shift in any app: email, Slack, Word, a browser." },
          { title: "Speak", text: "Talk naturally. You see the words as you go." },
          { title: "Let go", text: "Clean text appears at your cursor." },
        ]
      : [
          { title: "Hold", text: "Hold the Talk button, or the Space bar." },
          { title: "Speak", text: "Talk naturally. You see the words as you go." },
          { title: "Let go", text: "Clean text appears; copy it anywhere." },
        ],
    modes: [
      {
        name: "Dictation",
        text: "Clean text of what you said.",
        before: "uh I think we should, like, ship it",
        after: "I think we should ship it.",
      },
      {
        name: "Prompt",
        text: "A structured prompt for ChatGPT, Claude or Cursor.",
        before: "make the login page faster, it's slow",
        after: "Goal: speed up the login page. Context: …",
      },
      {
        name: "Email",
        text: "A tidy message in the right tone.",
        before: "tell ravi report is late, sorry",
        after: "Hi Ravi, the report will be a little late. Sorry!",
      },
    ],
    facts: [
      "English, Indian English, Tamil, Tanglish, Hinglish",
      "Sayvox never stores what you say",
      "Free to start",
    ],
  };
}

type Child = Node | string;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...children);
  return e;
}

function demoView(d: IntroDemo): HTMLElement {
  const keys = el("div", "demo-keys");
  d.trigger.forEach((k, i) => {
    if (i > 0) keys.append(el("span", "demo-plus", "+"));
    keys.append(el("kbd", d.trigger.length > 1 ? "demo-key" : "demo-key demo-key-wide", k));
  });

  const wave = el("div", "demo-wave");
  for (let i = 0; i < 12; i++) {
    const bar = el("span");
    bar.style.setProperty("--i", String(i));
    wave.append(bar);
  }

  const spoken = el(
    "p",
    "demo-spoken",
    ...d.spoken.map((p) => (p.filler ? el("span", "demo-filler", p.text) : p.text)),
  );
  const result = el("p", "demo-result", el("span", "demo-typed", d.result));
  const phases = el(
    "p",
    "demo-phases",
    ...d.phases.map((p, i) => el("span", `demo-phase p${i}`, p)),
  );

  const screen = el(
    "div",
    "demo-screen",
    el("div", "demo-dots", el("span"), el("span"), el("span")),
    wave,
    spoken,
    result,
  );
  // The demo is decoration; the steps below say the same thing in words.
  const demo = el("div", "demo", keys, screen, phases);
  demo.setAttribute("aria-hidden", "true");
  return demo;
}

/** Fill `root` with the introduction. Built with DOM calls, no innerHTML. */
export function renderIntro(root: HTMLElement, platform: Platform): void {
  const c = introContent(platform);
  const h2 = el("h2", "", c.title);
  h2.id = "intro-title";

  const head = el(
    "div",
    "intro-head",
    el("p", "intro-eyebrow", c.eyebrow),
    h2,
    el("p", "", c.lead),
  );
  const hero = el("div", "intro-hero", head, demoView(c.demo));

  const steps = el(
    "ol",
    "intro-steps",
    ...c.steps.map((s, i) =>
      el(
        "li",
        "",
        el("span", "step-n", String(i + 1)),
        el("strong", "", s.title),
        el("span", "", s.text),
      ),
    ),
  );

  const modes = el(
    "ul",
    "intro-modes",
    ...c.modes.map((m) =>
      el(
        "li",
        "",
        el("strong", "", m.name),
        el("span", "mode-text", m.text),
        el("span", "mode-before", m.before),
        el("span", "mode-after", m.after),
      ),
    ),
  );

  const facts = el("ul", "intro-facts", ...c.facts.map((f) => el("li", "", f)));

  root.classList.add("intro");
  root.setAttribute("aria-labelledby", h2.id);
  root.replaceChildren(
    hero,
    el("h3", "", "How it works"),
    steps,
    el("h3", "", "Three modes"),
    modes,
    facts,
  );
}
