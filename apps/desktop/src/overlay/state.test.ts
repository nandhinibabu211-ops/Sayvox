import { describe, expect, it } from "vitest";
import { drawnFor } from "./state";

describe("drawnFor", () => {
  it("shows the notch only for recording and for messages the user must see", () => {
    expect(drawnFor("listening")).toBe("listening");
    for (const kind of ["review", "blocked", "error"] as const)
      expect(drawnFor(kind)).toBe("message");
    for (const kind of ["hidden", "transcribing", "rewriting", "inserting", "inserted"] as const)
      expect(drawnFor(kind)).toBe("hidden");
  });
});
