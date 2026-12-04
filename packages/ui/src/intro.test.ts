import { describe, expect, it } from "vitest";
import { introContent } from "./intro";

describe("introContent", () => {
  it("tells desktop users the hotkey and that text lands at the cursor", () => {
    const c = introContent("desktop");
    expect(c.steps[0]).toContain("Ctrl + Shift");
    expect(c.steps[2]).toContain("cursor");
  });

  it("tells browser users to hold the Talk button and copy the result", () => {
    const c = introContent("web");
    expect(c.steps[0]).toContain("Talk button");
    expect(c.steps[2]).toContain("copy");
  });

  it("gives both apps the same title, lead and modes", () => {
    const web = introContent("web");
    const desktop = introContent("desktop");
    expect([web.title, web.lead, web.modes]).toEqual([desktop.title, desktop.lead, desktop.modes]);
    expect(web.modes.map((m) => m.name)).toEqual(["Dictation", "Prompt", "Email"]);
  });
});
