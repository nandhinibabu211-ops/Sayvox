import { describe, expect, it } from "vitest";
import { drawnFor } from "./state";

describe("drawnFor", () => {
  it("shows the notch while recording, while processing, and for messages to read", () => {
    expect(drawnFor("listening")).toBe("listening");
    for (const kind of [
      "transcribing",
      "rewriting",
      "inserting",
      "review",
      "blocked",
      "error",
    ] as const)
      expect(drawnFor(kind)).toBe("message");
    for (const kind of ["hidden", "inserted"] as const) expect(drawnFor(kind)).toBe("hidden");
  });
});
