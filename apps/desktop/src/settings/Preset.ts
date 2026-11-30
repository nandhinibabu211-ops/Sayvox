import type { SettingsResponse } from "@sayvox/shared";
import { h, save, type SettingsContext } from "./dom";
import { presetCards } from "./model";

/** Settings → Preset (T069): one card per preset in the plan. */
export function mountPreset(root: HTMLElement, ctx: SettingsContext): void {
  const group = h("div", { class: "cards", role: "radiogroup", "aria-label": "Preset" });

  root.replaceChildren(
    h("h2", {}, "Preset"),
    h(
      "p",
      { class: "hint" },
      "Chooses the AI models for Prompt and Email modes. Dictation isn't affected.",
    ),
    group,
  );

  const render = (s: SettingsResponse) => {
    // Sayvox is free for now: presets outside the plan aren't offered.
    const cards = presetCards(s).filter((c) => !c.locked);
    group.replaceChildren(
      ...cards.map((c) =>
        h(
          "button",
          {
            type: "button",
            role: "radio",
            class: `card${c.selected ? " selected" : ""}`,
            "aria-checked": String(c.selected),
            tabindex: c.selected ? 0 : -1,
            on: {
              click: () => {
                if (!c.selected) save(ctx, { preset: c.id });
              },
              keydown: (e) => {
                // Arrow keys move between cards (radio group pattern).
                const i = cards.indexOf(c);
                const d =
                  e.key === "ArrowRight" || e.key === "ArrowDown"
                    ? 1
                    : e.key === "ArrowLeft" || e.key === "ArrowUp"
                      ? -1
                      : 0;
                if (!d) return;
                e.preventDefault();
                const next = group.children[(i + d + cards.length) % cards.length] as HTMLElement;
                next.focus();
              },
            },
          },
          h("strong", {}, c.name),
          c.recommended ? h("span", { class: "tag" }, "Recommended") : null,
          h("span", { class: "hint" }, c.hint),
        ),
      ),
    );
  };
  if (ctx.store.current) render(ctx.store.current);
  ctx.store.subscribe(render);
}
