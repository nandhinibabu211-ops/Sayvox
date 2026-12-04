import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { apiErrorMessage, ApiFailure } from "./appMessages";
import { authErrorMessage } from "./authMessages";
import { webConfig } from "./config";
import { AUTH_UNAVAILABLE, resetPassword, tryWebAuth } from "./webAuth";
import { byUser, formatInr, formatUsd, type AdminPrompts, type UserBreakdown } from "./adminData";

/**
 * Admin page (admin.html): the number of users and each user's cost per prompt, from
 * GET /v1/admin/prompts. The API decides who is an admin (ADMIN_EMAILS); this page only shows what it returns. The sign-in is kept in this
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

async function load(): Promise<void> {
  if (!user) return;
  show("Loading…");
  try {
    const res = await fetch(`${config.apiBaseUrl}/v1/admin/prompts`, {
      headers: { authorization: `Bearer ${await user.getIdToken()}` },
      cache: "no-store",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string };
      } | null;
      throw new ApiFailure(res.status, body?.error?.code, body?.error?.message);
    }
    render((await res.json()) as AdminPrompts);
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
