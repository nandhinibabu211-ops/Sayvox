import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { apiErrorMessage, ApiFailure } from "./appMessages";
import { authErrorMessage } from "./authMessages";
import { webConfig } from "./config";
import { AUTH_UNAVAILABLE, resetPassword, tryWebAuth } from "./webAuth";
import { byUser, formatInr, formatUsd, type AdminPrompts, type UserBreakdown } from "./adminData";
import {
  countNew,
  detailLine,
  STATUS_LABEL,
  supportQuery,
  TYPE_LABEL,
  type SupportList,
  type SupportMessage,
  type SupportStatus,
} from "./supportData";

/**
 * Admin page (admin.html): the number of users and each user's cost per prompt, from
 * GET /v1/admin/prompts; and the Support tab, the messages users send from the app
 * (GET /v1/admin/support, status changes with PATCH /v1/admin/support/:id). The API decides who is an admin (ADMIN_EMAILS); this page only shows what it returns. The sign-in is kept in this
 * browser until Sign out (owner, 2026-12-03), so coming back doesn't ask for the password.
 */
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Wired before sign-in setup, so it works even if that fails.
const showPassword = $<HTMLInputElement>("show-password");
showPassword.addEventListener("change", () => {
  $<HTMLInputElement>("password").type = showPassword.checked ? "text" : "password";
});

const config = webConfig();
// Null when Firebase can't start (no key): the form then explains instead of doing nothing.
const auth = tryWebAuth(config);

const status = $<HTMLParagraphElement>("status");
let user: User | null = null;

const show = (text: string, isError = false) => {
  status.textContent = text;
  status.classList.toggle("error", isError);
};
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  cls?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function row(cells: (string | [string, string?] | HTMLTableCellElement)[]): HTMLTableRowElement {
  const tr = el("tr");
  tr.append(
    ...cells.map((c) =>
      c instanceof HTMLTableCellElement
        ? c
        : typeof c === "string"
          ? el("td", c)
          : el("td", c[0], c[1]),
    ),
  );
  return tr;
}

/** A cost cell: rupees, with the exact US$ amount under it. */
function costCell(usd: number, rate: number | null, approx = false): HTMLTableCellElement {
  const mark = approx ? "≈ " : "";
  const td = el("td", undefined, "num cost");
  td.append(el("span", mark + formatInr(usd, rate)), el("span", mark + formatUsd(usd), "usd"));
  return td;
}

const promptsNoun = (n: number) => `${n} ${n === 1 ? "prompt" : "prompts"}`;

function renderSummary(users: UserBreakdown[], rate: number | null): void {
  const rows = users.map((u) =>
    row([u.email, [String(u.prompts.length), "num"], costCell(u.totalUsd, rate)]),
  );
  if (!rows.length) {
    const td = el("td", "No prompts yet.", "empty");
    td.colSpan = 3;
    rows.push(row([td]));
  }
  $<HTMLTableElement>("summary").tBodies[0]!.replaceChildren(...rows);
}

/** One user's prompts: Prompt 1, 2, 3... each with its cost split, then their totals. */
function userTable(u: UserBreakdown, rate: number | null): HTMLElement {
  const section = el("section", undefined, "user");
  section.append(el("h2", `${u.email} (${promptsNoun(u.prompts.length)})`));

  const table = el("table");
  const head = el("tr");
  head.append(
    el("th", "Prompt"),
    el("th", "Time"),
    el("th", "Speech-to-text", "num"),
    el("th", "AI rewrite", "num"),
    el("th", "Total", "num"),
  );
  table.append(el("thead"), el("tbody"), el("tfoot"));
  table.tHead!.append(head);
  table.tBodies[0]!.append(
    ...u.prompts.map((p) =>
      row([
        `Prompt ${p.n}`,
        when(p.at),
        costCell(p.speechCostUsd, rate, p.estimated),
        costCell(p.aiCostUsd, rate, p.estimated),
        costCell(p.costUsd, rate, p.estimated),
      ]),
    ),
  );
  table.tFoot!.append(
    row([
      `Total for ${promptsNoun(u.prompts.length)}`,
      "",
      costCell(u.speechUsd, rate),
      costCell(u.aiUsd, rate),
      costCell(u.totalUsd, rate),
    ]),
  );
  const wrap = el("div", undefined, "table-wrap");
  wrap.append(table);
  section.append(wrap);
  return section;
}

function render(d: AdminPrompts): void {
  const users = byUser(d.prompts);
  $<HTMLElement>("total-users").textContent = d.totalUsers.toLocaleString("en-IN");
  $<HTMLElement>("users-with-prompts").textContent = users.length.toLocaleString("en-IN");
  renderSummary(users, d.inrPerUsd);
  $<HTMLDivElement>("breakdown").replaceChildren(...users.map((u) => userTable(u, d.inrPerUsd)));
}

/** An admin API call with this user's ID token; throws ApiFailure on an error answer. */
async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${config.apiBaseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      authorization: `Bearer ${await user!.getIdToken()}`,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiFailure(res.status, body?.error?.code, body?.error?.message);
  }
  return res;
}

function failed(err: unknown): void {
  if (err instanceof ApiFailure && err.status === 403) {
    show("This account isn't an admin. Sign in with an admin account.", true);
    $<HTMLElement>("admin-view").hidden = true;
    return;
  }
  show(apiErrorMessage(err), true);
}

async function load(): Promise<void> {
  if (!user) return;
  show("Loading…");
  try {
    render((await (await api("/v1/admin/prompts")).json()) as AdminPrompts);
    show("");
  } catch (err) {
    failed(err);
  }
}

// --- Support tab ---

let supportShown = false;

function setNewBadge(n: number): void {
  const badge = $<HTMLSpanElement>("support-new");
  badge.hidden = n === 0;
  badge.textContent = String(n);
}

function supportCard(m: SupportMessage): HTMLElement {
  const card = el("article", undefined, `support ${m.type} ${m.status}`);

  const head = el("div", undefined, "support-head");
  head.append(el("span", TYPE_LABEL[m.type], `pill ${m.type}`), el("strong", m.email));
  head.append(el("span", when(m.at), "hint"));
  const status = el("select");
  status.setAttribute("aria-label", `Status of the message from ${m.email}`);
  for (const value of Object.keys(STATUS_LABEL) as SupportStatus[]) {
    const option = el("option", STATUS_LABEL[value]);
    option.value = value;
    option.selected = value === m.status;
    status.append(option);
  }
  status.addEventListener("change", () => void changeStatus(m, status, card));
  head.append(status);

  const details = el("p", detailLine(m), "hint");
  card.append(head, el("p", m.message, "support-text"), details);
  if (m.lastProblem) card.append(el("p", `Last problem in the app: ${m.lastProblem}`, "hint"));
  return card;
}

async function changeStatus(
  m: SupportMessage,
  select: HTMLSelectElement,
  card: HTMLElement,
): Promise<void> {
  const next = select.value as SupportStatus;
  const before = m.status;
  select.disabled = true;
  try {
    await api(`/v1/admin/support/${encodeURIComponent(m.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: next }),
    });
    m.status = next;
    card.classList.replace(before, next);
    const badge = $<HTMLSpanElement>("support-new");
    const n =
      Number(badge.textContent || 0) + (next === "new" ? 1 : 0) - (before === "new" ? 1 : 0);
    setNewBadge(Math.max(0, n));
    show(`Marked ${STATUS_LABEL[next].toLowerCase()}.`);
  } catch (err) {
    select.value = before;
    failed(err);
  } finally {
    select.disabled = false;
  }
}

async function loadSupport(): Promise<void> {
  if (!user) return;
  show("Loading…");
  const type = $<HTMLSelectElement>("support-type").value;
  const status = $<HTMLSelectElement>("support-status").value;
  try {
    const { messages } = (await (
      await api(`/v1/admin/support${supportQuery(type, status)}`)
    ).json()) as SupportList;
    const list = $<HTMLDivElement>("support-list");
    list.replaceChildren(
      ...(messages.length ? messages.map(supportCard) : [el("p", "No messages.", "empty")]),
    );
    if (!type && !status) setNewBadge(countNew(messages));
    show("");
  } catch (err) {
    failed(err);
  }
}

/** The new-message count on the tab, without changing what the Support tab shows. */
async function refreshNewBadge(): Promise<void> {
  try {
    const { messages } = (await (
      await api(`/v1/admin/support${supportQuery("", "new")}`)
    ).json()) as SupportList;
    setNewBadge(messages.length);
  } catch {
    // The badge is a hint; the Support tab shows any error.
  }
}

function showTab(support: boolean): void {
  supportShown = support;
  $<HTMLElement>("prompts-view").hidden = support;
  $<HTMLElement>("support-view").hidden = !support;
  $<HTMLButtonElement>("tab-prompts").setAttribute("aria-selected", String(!support));
  $<HTMLButtonElement>("tab-support").setAttribute("aria-selected", String(support));
  void (support ? loadSupport() : load());
}

$<HTMLButtonElement>("tab-prompts").addEventListener("click", () => showTab(false));
$<HTMLButtonElement>("tab-support").addEventListener("click", () => showTab(true));
$<HTMLButtonElement>("support-refresh").addEventListener("click", () => void loadSupport());
$<HTMLSelectElement>("support-type").addEventListener("change", () => void loadSupport());
$<HTMLSelectElement>("support-status").addEventListener("change", () => void loadSupport());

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
  void (supportShown ? loadSupport() : load());
  void refreshNewBadge();
}

// Coming back later: the saved sign-in is restored here, no password needed.
if (auth) {
  onAuthStateChanged(auth, (u) => {
    if (u) signedIn(u);
  });
} else {
  show(AUTH_UNAVAILABLE, true);
}

$<HTMLFormElement>("signin-form").addEventListener("submit", (e) => {
  e.preventDefault(); // never a plain form post: that would put the password in the URL
  if (!auth) return show(AUTH_UNAVAILABLE, true);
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

$<HTMLButtonElement>("reset").addEventListener("click", () =>
  auth
    ? void resetPassword(auth, $<HTMLInputElement>("email").value.trim(), show)
    : show(AUTH_UNAVAILABLE, true),
);

$<HTMLButtonElement>("signout").addEventListener("click", () => {
  void (auth ? signOut(auth) : Promise.resolve()).finally(() => {
    user = null;
    showAdmin(false);
    show("Signed out.");
  });
});

$<HTMLButtonElement>("refresh").addEventListener("click", () => void load());
