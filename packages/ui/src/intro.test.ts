import { describe, expect, it } from "vitest";
import { introContent } from "./intro";

describe("introContent", () => {
  it("shows desktop users the hotkey and that text lands at the cursor", () => {
    const c = introContent("desktop");
    expect(c.demo.trigger).toEqual(["Ctrl", "Shift"]);
    expect(c.steps[0]?.text).toContain("Ctrl + Shift");
    expect(c.steps[2]?.text).toContain("cursor");
    expect(c.demo.phases[2]).toContain("cursor");
  });

  it("shows browser users the Talk button and that they copy the result", () => {
    const c = introContent("web");
    expect(c.demo.trigger).toEqual(["Hold to talk"]);
    expect(c.steps[0]?.text).toContain("Talk button");
    expect(c.steps[2]?.text).toContain("copy");
    expect(c.demo.phases[2]).toContain("copy");
  });

  it("demo result is the spoken words without the fillers", () => {
    const { demo } = introContent("web");
    const kept = demo.spoken
      .filter((p) => !p.filler)
      .map((p) => p.text)
      .join("")
      .trim();
    expect(demo.result.toLowerCase()).toBe(`${kept}.`.toLowerCase());
  });

  it("gives both apps the same title, lead, modes and facts", () => {
    const web = introContent("web");
    const desktop = introContent("desktop");
    expect([web.title, web.lead, web.modes, web.facts]).toEqual([
      desktop.title,
      desktop.lead,
      desktop.modes,
      desktop.facts,
    ]);
    expect(web.modes.map((m) => m.name)).toEqual(["Dictation", "Prompt", "Email"]);
  });
});
