import type { CheckoutResponse, UsageResponse } from "@sayvox/shared";
import { openUrl } from "@tauri-apps/plugin-opener";
import { errorMessage, h, type SettingsContext } from "./dom";
import {
  canCancel,
  creditsLine,
  meters,
  offerSummary,
  packLabel,
  perPromptLabel,
  priceLabel,
  subscriptionLine,
} from "./usageModel";

/**
 * Settings → Usage & Plan (Story 2.8 / T085, upgrade via Razorpay T089). Payment happens on
 * Razorpay's hosted page in the browser; the plan changes when Razorpay's webhook arrives,
 * so after checkout this screen polls until it does.
 */
const POLL_MS = 5_000;
const POLL_FOR_MS = 10 * 60_000;

export function mountUsage(
  root: HTMLElement,
  ctx: SettingsContext,
): { refresh: () => Promise<void> } {
  const body = h("div", { class: "usage" });
  root.replaceChildren(h("h2", {}, "Usage & Plan"), body);
  let polling: ReturnType<typeof setInterval> | undefined;

  const load = () => ctx.api.json<UsageResponse>("/v1/usage");

  const stopPolling = () => {
    if (polling) clearInterval(polling);
    polling = undefined;
  };

  /** Open Razorpay's page, then poll until the webhook has changed what `done` checks. */
  async function pay(
    path: string,
    body: object,
    button: HTMLButtonElement,
    done: (before: UsageResponse | null, now: UsageResponse) => string | null,
  ): Promise<void> {
    button.disabled = true;
    ctx.status("Opening secure checkout in your browser…");
    try {
      const before = await load().catch(() => null);
      const { url } = await ctx.api.json<CheckoutResponse>(path, {
        method: "POST",
        body: JSON.stringify(body),
      });
      await openUrl(url);
      ctx.status("Finish the payment in your browser. This page updates when it's done.");
      const until = Date.now() + POLL_FOR_MS;
      stopPolling();
      polling = setInterval(() => {
        if (Date.now() > until) return stopPolling();
        void load()
          .then((u) => {
            render(u);
            const message = done(before, u);
            if (message) {
              stopPolling();
              ctx.status(message);
            }
          })
          .catch(() => {});
      }, POLL_MS);
    } catch (err) {
      ctx.status(errorMessage(err));
    } finally {
      button.disabled = false;
    }
  }

  const upgrade = (planId: string, button: HTMLButtonElement) =>
    pay("/v1/billing/checkout", { planId }, button, (before, u) =>
      u.planId !== before?.planId ? `You're on ${u.planName} now. Thank you!` : null,
    );

  const topUp = (button: HTMLButtonElement) =>
    pay("/v1/billing/credits", {}, button, (before, u) =>
      (u.credits ?? 0) > (before?.credits ?? 0)
        ? `Added. You have ${u.credits} pay-as-you-go prompts.`
        : null,
    );

  async function cancel(u: UsageResponse, button: HTMLButtonElement): Promise<void> {
    const end = u.subscription?.currentPeriodEnd
      ? new Date(u.subscription.currentPeriodEnd).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
        })
      : "the end of this billing period";
    if (!window.confirm(`Cancel ${u.planName}? You keep it until ${end}, then move to Free.`))
      return;
    button.disabled = true;
    try {
      await ctx.api.json("/v1/billing/cancel", { method: "POST", body: "{}" });
      ctx.status(`Cancelled. ${u.planName} stays until ${end}.`);
      render(await load());
    } catch (err) {
      ctx.status(errorMessage(err));
      button.disabled = false;
    }
  }

  function render(u: UsageResponse): void {
    const sub = subscriptionLine(u);
    const parts: (Node | null)[] = [
      h("p", {}, "Plan: ", h("strong", {}, u.planName)),
      sub ? h("p", { class: "hint" }, sub) : null,
      creditsLine(u) ? h("p", {}, creditsLine(u)) : null,
      ...meters(u).map((m) =>
        h(
          "div",
          { class: `meter ${m.level}` },
          h("div", { class: "row" }, h("span", {}, m.label), h("span", {}, m.text)),
          h("progress", { max: 100, value: m.percent, "aria-label": `${m.label}: ${m.text}` }),
          h("span", { class: "hint" }, m.resets),
        ),
      ),
      ...u.upgrades.map((p) => {
        const button = h("button", { type: "button", class: "primary" }, `Upgrade to ${p.name}`);
        button.addEventListener("click", () => void upgrade(p.planId, button));
        return h(
          "div",
          { class: "card offer" },
          h("strong", {}, p.name),
          h("span", {}, priceLabel(p)),
          h("span", { class: "hint" }, offerSummary(p)),
          button,
          h("span", { class: "hint" }, "Paid securely through Razorpay. Cancel any time."),
        );
      }),
      u.creditPack
        ? (() => {
            const pack = u.creditPack;
            const button = h("button", { type: "button" }, packLabel(pack));
            button.addEventListener("click", () => void topUp(button));
            return h(
              "div",
              { class: "card offer" },
              h("strong", {}, "Pay as you go"),
              h("span", {}, perPromptLabel(pack)),
              h(
                "span",
                { class: "hint" },
                "Used only after your plan's prompts run out. One prompt = one dictation.",
              ),
              button,
              h("span", { class: "hint" }, "One-time payment through Razorpay."),
            );
          })()
        : null,
      !u.billingAvailable && u.planId === "free"
        ? h("p", { class: "hint" }, "Sayvox is free for now. Limits reset automatically.")
        : null,
      canCancel(u)
        ? (() => {
            const b = h("button", { type: "button", class: "link" }, `Cancel ${u.planName}`);
            b.addEventListener("click", () => void cancel(u, b));
            return b;
          })()
        : null,
    ];
    body.replaceChildren(...parts.filter((n): n is Node => n !== null));
  }

  async function refresh(): Promise<void> {
    try {
      render(await load());
    } catch (err) {
      body.replaceChildren(h("p", { class: "hint" }, `Couldn't load usage. ${errorMessage(err)}`));
    }
  }

  void refresh();
  return { refresh };
}
