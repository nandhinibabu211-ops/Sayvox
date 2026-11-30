import { describe, expect, it } from "vitest";
import { webConfig } from "./config";

describe("webConfig", () => {
  it("prefers the runtime /config.js values (one image for every environment)", () => {
    expect(
      webConfig(
        {
          apiKey: "runtime",
          apiBaseUrl: "https://api.example/",
          authDomain: "d.example",
        },
        { VITE_FIREBASE_API_KEY: "build" },
      ),
    ).toEqual({
      apiKey: "runtime",
      apiBaseUrl: "https://api.example",
      authDomain: "d.example",
    });
  });

  it("falls back to build-time env for local dev", () => {
    expect(webConfig(undefined, { VITE_FIREBASE_API_KEY: "dev" })).toEqual({
      apiKey: "dev",
      apiBaseUrl: "",
      authDomain: "sayvox-app-2026.firebaseapp.com",
    });
  });

  it("treats empty runtime values (unset env in nginx) as missing", () => {
    expect(webConfig({ apiKey: "" }, { VITE_FIREBASE_API_KEY: "dev" }).apiKey).toBe("dev");
  });
});
