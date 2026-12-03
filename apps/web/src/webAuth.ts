import { initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  sendPasswordResetEmail,
  type Auth,
} from "firebase/auth";
import { authErrorMessage, RESET_SENT } from "./authMessages";
import type { WebConfig } from "./config";

/**
 * Sign-in shared by the home page, /app and /admin (owner, 2026-12-03): kept in this browser
 * until Sign out, so coming back never asks for the password again. Same Firebase app and
 * storage on every page, so signing in on one signs in on all. Only the sign-in is stored,
 * never audio or text. (/signin, the desktop hand-off, stays in memory on purpose.)
 */
export function webAuth(config: WebConfig): Auth {
  const app = initializeApp({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: "sayvox-app-2026",
  });
  return initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  });
}

/**
 * "Forgot password?": emails a link to set a new password. Same answer whether or not the
 * account exists, so the page can't be used to find out who has a Sayvox account.
 */
export async function resetPassword(
  auth: Auth,
  email: string,
  show: (text: string, isError?: boolean) => void,
): Promise<void> {
  if (!email) return show(authErrorMessage("missing-email"), true);
  try {
    await sendPasswordResetEmail(auth, email);
    show(RESET_SENT);
  } catch (err) {
    const code = (err as { code?: string }).code ?? "";
    if (code.includes("user-not-found") || code.includes("invalid-credential")) show(RESET_SENT);
    else show(authErrorMessage(code), true);
  }
}
