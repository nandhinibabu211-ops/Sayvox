import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { apiErrorMessage, ApiFailure } from "./appMessages";
import { authErrorMessage } from "./authMessages";
import { webConfig } from "./config";
import { resetPassword, webAuth } from "./webAuth";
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
const auth = webAuth(config);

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

function row(cells: [string, string?][]): HTMLTableRowElement {
  const tr = el("tr");
  tr.append(...cells.map(([text, cls]) => el("td", text, cls)));
  return tr;
}

/** A table of one user's prompts: Prompt 1, 2, 3... each with its cost, then their total. */
function userTable(u: UserBreakdown, rate: number | null): HTMLElement {
  const approx = (p: { estimated: boolean }, text: string) => (p.estimated ? `≈ ${text}` : text);
  const section = el("section", undefined, "user");
  const noun = u.prompts.length === 1 ? "prompt" : "prompts";
  section.append(el("h2", `${u.email} (${u.prompts.length} ${noun})`));

  const table = el("table");
  const head = el("tr");
  head.append(
    el("th", "Prompt"),
    el("th", "Time"),
    el("th", "Cost (₹)", "num"),
    el("th", "Cost (US$)", "num"),
  );
  table.append(el("thead"), el("tbody"), el("tfoot"));
  table.tHead!.append(head);
  table.tBodies[0]!.append(
    ...u.prompts.map((p) =>
      row([
        [`Prompt ${p.n}`],
        [when(p.at)],
        [approx(p, formatInr(p.costUsd, rate)), "num"],
        [approx(p, formatUsd(p.costUsd)), "num"],
      ]),
    ),
  );
  table.tFoot!.append(
    row([
      [`Total for ${u.prompts.length} ${noun}`],
      [""],
      [formatInr(u.totalUsd, rate), "num"],
      [formatUsd(u.totalUsd), "num"],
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
  const list = $<HTMLDivElement>("breakdown");
  if (!users.length) list.replaceChildren(el("p", "No prompts yet.", "hint"));
  else list.replaceChildren(...users.map((u) => userTable(u, d.inrPerUsd)));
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

$<HTMLButtonElement>("reset").addEventListener(
  "click",
  () => void resetPassword(auth, $<HTMLInputElement>("email").value.trim(), show),
);

$<HTMLButtonElement>("signout").addEventListener("click", () => {
  void signOut(auth).finally(() => {
    user = null;
    showAdmin(false);
    show("Signed out.");
  });
});

$<HTMLButtonElement>("refresh").addEventListener("click", () => void load());
