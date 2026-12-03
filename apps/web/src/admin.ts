import { initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { apiErrorMessage, ApiFailure } from "./appMessages";
import { authErrorMessage } from "./authMessages";
import { webConfig } from "./config";
import {
  costPerPrompt,
  formatInr,
  formatUsd,
  promptSummary,
  sortUsers,
  withRunningTotals,
  type AdminPrompts,
  type AdminUsage,
  type SortKey,
} from "./adminData";

/**
 * Admin page (admin.html): usage per user from GET /v1/admin/usage. The API decides who is
 * an admin (ADMIN_EMAILS); this page only shows what it returns. The sign-in is kept in this
 * browser until Sign out (owner, 2026-12-03), so coming back doesn't ask for the password.
 */
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Wired before sign-in setup, so it works even if that fails.
const showPassword = $<HTMLInputElement>("show-password");
showPassword.addEventListener("change", () => {
  $<HTMLInputElement>("password").type = showPassword.checked ? "text" : "password";
});

const config = webConfig();
const auth = initializeAuth(
  initializeApp({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: "sayvox-app-2026",
  }),
  { persistence: [indexedDBLocalPersistence, browserLocalPersistence] },
);

const status = $<HTMLParagraphElement>("status");
const daysSelect = $<HTMLSelectElement>("days");
const promptUser = $<HTMLSelectElement>("prompt-user");
let user: User | null = null;
let data: AdminUsage | null = null;
let sort: { key: SortKey; dir: 1 | -1 } = { key: "dictations", dir: -1 };

const show = (text: string, isError = false) => {
  status.textContent = text;
  status.classList.toggle("error", isError);
};
const fmt = (n: number) => n.toLocaleString("en-IN");
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";

function cell(text: string, cls?: string, title?: string): HTMLTableCellElement {
  const td = document.createElement("td");
  td.textContent = text;
  if (cls) td.className = cls;
  if (title) td.title = title;
  return td;
}

function renderTotals(d: AdminUsage): void {
  const t = d.totals;
  const tiles: [string, string][] = [
    ["Active users", fmt(t.users)],
    ["Prompts", fmt(t.dictations)],
    ["Cost per prompt (₹)", formatInr(costPerPrompt(t.costUsd, t.dictations), d.inrPerUsd)],
    ["Total cost (₹)", formatInr(t.costUsd, d.inrPerUsd)],
    ["Cost per prompt (US$)", formatUsd(costPerPrompt(t.costUsd, t.dictations))],
    ["Total cost (US$)", formatUsd(t.costUsd)],
    ["AI rewrites", fmt(t.aiRewrites)],
    ["Characters spoken", fmt(t.speechChars)],
    ["Characters written", fmt(t.resultChars)],
    ["Tokens", fmt(t.inputTokens + t.outputTokens)],
    ["Audio minutes", fmt(t.audioMinutes)],
  ];
  $<HTMLDivElement>("totals").replaceChildren(
    ...tiles.map(([name, value]) => {
      const div = document.createElement("div");
      div.className = "tile";
      const v = document.createElement("div");
      v.className = "value";
      v.textContent = value;
      const n = document.createElement("div");
      n.className = "name";
      n.textContent = name;
      div.append(v, n);
      return div;
    }),
  );
}

function renderUsers(d: AdminUsage): void {
  const body = $<HTMLTableElement>("users").tBodies[0]!;
  const rows = sortUsers(d.users, sort.key, sort.dir).map((u) => {
    const tr = document.createElement("tr");
    tr.dataset["email"] = u.email;
    tr.title = `Show ${u.email}'s prompts`;
    const perPrompt = costPerPrompt(u.costUsd, u.dictations);
    // Hover a total: "3 prompts × ₹20.00 = ₹60.00".
    const math = (each: string, total: string) =>
      u.dictations > 0 ? `${fmt(u.dictations)} prompts × ${each} = ${total}` : undefined;
    tr.append(
      cell(u.email),
      cell(u.plan),
      cell(fmt(u.dictations), "num"),
      cell(formatInr(perPrompt, d.inrPerUsd), "num"),
      cell(
        formatInr(u.costUsd, d.inrPerUsd),
        "num",
        math(formatInr(perPrompt, d.inrPerUsd), formatInr(u.costUsd, d.inrPerUsd)),
      ),
      cell(formatUsd(perPrompt), "num"),
      cell(formatUsd(u.costUsd), "num", math(formatUsd(perPrompt), formatUsd(u.costUsd))),
      cell(fmt(u.credits), "num"),
      cell(fmt(u.aiRewrites), "num"),
      cell(fmt(u.speechChars), "num"),
      cell(fmt(u.resultChars), "num"),
      cell(fmt(u.inputTokens + u.outputTokens), "num"),
      cell(fmt(u.audioMinutes), "num"),
      cell(when(u.lastActive)),
    );
    return tr;
  });
  if (!rows.length) rows.push(emptyRow(14, "No dictations in this period."));
  body.replaceChildren(...rows);
  for (const th of $<HTMLTableElement>("users").querySelectorAll<HTMLElement>("th")) {
    const on = th.dataset["key"] === sort.key;
    if (on) th.setAttribute("aria-sort", sort.dir === 1 ? "ascending" : "descending");
    else th.removeAttribute("aria-sort");
  }
}

function emptyRow(span: number, text: string): HTMLTableRowElement {
  const tr = document.createElement("tr");
  const td = cell(text, "empty");
  td.colSpan = span;
  tr.append(td);
  return tr;
}

function renderDaily(d: AdminUsage): void {
  const rows = d.daily.map((day) => {
    const tr = document.createElement("tr");
    tr.append(
      cell(day.day),
      cell(fmt(day.activeUsers), "num"),
      cell(fmt(day.dictations), "num"),
      cell(fmt(day.speechChars), "num"),
      cell(fmt(day.inputTokens + day.outputTokens), "num"),
    );
    return tr;
  });
  if (!rows.length) rows.push(emptyRow(5, "No dictations in this period."));
  $<HTMLTableElement>("daily").tBodies[0]!.replaceChildren(...rows);
}

function renderUserFilter(d: AdminUsage): void {
  const keep = promptUser.value;
  const options = d.users.map((u) => new Option(u.email, u.email));
  promptUser.replaceChildren(new Option("All users", ""), ...options);
  promptUser.value = d.users.some((u) => u.email === keep) ? keep : "";
}

function renderPrompts(d: AdminPrompts): void {
  const rate = d.inrPerUsd;
  const approx = (p: { estimated: boolean }, text: string) => (p.estimated ? `≈ ${text}` : text);
  const rows = withRunningTotals(d.prompts).map((p) => {
    const tr = document.createElement("tr");
    tr.append(
      cell(fmt(p.n), "num"),
      cell(when(p.at)),
      cell(p.email),
      cell(p.mode ?? "—"),
      cell(p.model ?? "None (raw text)"),
      cell(fmt(p.audioSeconds), "num"),
      cell(fmt(p.inputTokens), "num"),
      cell(fmt(p.outputTokens), "num"),
      cell(approx(p, formatUsd(p.speechCostUsd)), "num"),
      cell(approx(p, formatUsd(p.aiCostUsd)), "num"),
      cell(approx(p, formatUsd(p.costUsd)), "num"),
      cell(approx(p, formatInr(p.costUsd, rate)), "num"),
      cell(formatInr(p.runningUsd, rate), "num", `${fmt(p.n)} prompts so far`),
      cell(formatUsd(p.runningUsd), "num"),
    );
    return tr;
  });
  if (!rows.length) rows.push(emptyRow(14, "No prompts in this period."));
  $<HTMLTableElement>("prompts").tBodies[0]!.replaceChildren(...rows);
  $<HTMLParagraphElement>("prompt-summary").textContent = promptSummary(d);
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${config.apiBaseUrl}${path}`, {
    headers: { authorization: `Bearer ${await user!.getIdToken()}` },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiFailure(res.status, body?.error?.code, body?.error?.message);
  }
  return (await res.json()) as T;
}

const promptsPath = () =>
  `/v1/admin/prompts?days=${daysSelect.value}` +
  (promptUser.value ? `&email=${encodeURIComponent(promptUser.value)}` : "");

async function loadPrompts(): Promise<void> {
  if (!user) return;
  show("Loading…");
  try {
    renderPrompts(await getJson<AdminPrompts>(promptsPath()));
    show("");
  } catch (err) {
    show(apiErrorMessage(err), true);
  }
}

async function load(): Promise<void> {
  if (!user) return;
  show("Loading…");
  try {
    const [usage, prompts] = await Promise.all([
      getJson<AdminUsage>(`/v1/admin/usage?days=${daysSelect.value}`),
      getJson<AdminPrompts>(promptsPath()),
    ]);
    data = usage;
    renderTotals(data);
    renderUsers(data);
    renderUserFilter(data);
    renderPrompts(prompts);
    renderDaily(data);
    $<HTMLSpanElement>("updated").textContent = `Updated ${when(new Date().toISOString())}`;
    $<HTMLSpanElement>("rate").textContent =
      data.inrPerUsd === null
        ? "Rupee rate unavailable right now; costs in ₹ show as —."
        : `₹ at 1 US$ = ₹${data.inrPerUsd} (European Central Bank rate, ${data.rateDate}).`;
    show("");
  } catch (err) {
    if (err instanceof ApiFailure && err.status === 403) {
      show("This account isn't an admin. Sign in with an admin account.", true);
      $<HTMLElement>("admin-view").hidden = true;
      return;
    }
    show(apiErrorMessage(err), true);
  }
}

function showAdmin(signedIn: boolean): void {
  $<HTMLElement>("signin-view").hidden = signedIn;
  $<HTMLElement>("admin-view").hidden = !signedIn;
  $<HTMLButtonElement>("signout").hidden = !signedIn;
  $<HTMLSpanElement>("who").textContent = signedIn ? (user?.email ?? "") : "";
}

if (!config.apiBaseUrl) show("This page isn't connected to a Sayvox server yet.", true);

function signedIn(u: User): void {
  if (user?.uid === u.uid) return; // the form and the saved sign-in can both report it
  user = u;
  showAdmin(true);
  void load();
}

// Coming back later: the saved sign-in is restored here, no password needed.
onAuthStateChanged(auth, (u) => {
  if (u) signedIn(u);
});

$<HTMLFormElement>("signin-form").addEventListener("submit", (e) => {
  e.preventDefault();
  show("Signing in…");
  signInWithEmailAndPassword(
    auth,
    $<HTMLInputElement>("email").value.trim(),
    $<HTMLInputElement>("password").value,
  )
    .then((cred) => {
      $<HTMLInputElement>("password").value = "";
      $<HTMLInputElement>("password").type = "password";
      showPassword.checked = false;
      signedIn(cred.user);
    })
    .catch((err: unknown) => show(authErrorMessage((err as { code?: string }).code), true));
});

$<HTMLButtonElement>("signout").addEventListener("click", () => {
  void signOut(auth).finally(() => {
    user = null;
    data = null;
    showAdmin(false);
    show("Signed out.");
  });
});

daysSelect.addEventListener("change", () => void load());
promptUser.addEventListener("change", () => void loadPrompts());
$<HTMLTableElement>("users").tBodies[0]!.addEventListener("click", (e) => {
  const email = (e.target as HTMLElement).closest<HTMLElement>("tr[data-email]")?.dataset["email"];
  if (!email) return;
  promptUser.value = email;
  void loadPrompts().then(() => $<HTMLElement>("prompts").scrollIntoView({ block: "start" }));
});
$<HTMLButtonElement>("refresh").addEventListener("click", () => void load());

for (const th of $<HTMLTableElement>("users").querySelectorAll<HTMLElement>("th[data-key]")) {
  th.addEventListener("click", () => {
    const key = th.dataset["key"] as SortKey;
    sort = { key, dir: sort.key === key ? (sort.dir === 1 ? -1 : 1) : key === "email" ? 1 : -1 };
    if (data) renderUsers(data);
  });
}
