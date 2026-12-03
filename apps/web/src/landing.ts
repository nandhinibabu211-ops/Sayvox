import { onAuthStateChanged, signOut } from "firebase/auth";
import { webConfig } from "./config";
import { webAuth } from "./webAuth";

/**
 * Home page: if this browser is already signed in (on /app or /admin), say so and open the
 * app straight away, without asking for the password again.
 */
const config = webConfig();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const bar = $<HTMLParagraphElement>("account");
const tryLink = $<HTMLAnchorElement>("try-app");

if (config.apiKey) {
  const auth = webAuth(config);
  onAuthStateChanged(auth, (u) => {
    bar.hidden = !u;
    $<HTMLElement>("account-email").textContent = u?.email ?? "";
    tryLink.textContent = u ? "Open Sayvox in your browser" : "Try it in your browser";
  });
  $<HTMLButtonElement>("account-signout").addEventListener("click", () => void signOut(auth));
}
