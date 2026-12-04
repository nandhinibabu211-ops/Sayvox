import { describe, expect, it } from "vitest";
import { tryWebAuth } from "./webAuth";

describe("tryWebAuth", () => {
  it("returns null instead of throwing when there is no Firebase key (local vite dev)", () => {
    expect(
      tryWebAuth({ apiKey: "", apiBaseUrl: "", authDomain: "sayvox-app-2026.firebaseapp.com" }),
    ).toBeNull();
  });
});
