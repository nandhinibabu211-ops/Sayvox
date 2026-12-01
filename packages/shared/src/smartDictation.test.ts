import { describe, expect, it } from "vitest";
import { needsSmartDictation } from "./smartDictation";

describe("needsSmartDictation", () => {
  it("is on for Tamil and Tanglish, in any script and with any language setting", () => {
    for (const hint of [null, undefined, "auto", "ta", "tanglish"]) {
      expect(needsSmartDictation("நாளைக்கு client meeting இருக்கு", hint)).toBe(true);
      expect(needsSmartDictation("நாளைக்கு வரேன்", hint)).toBe(true);
      expect(needsSmartDictation("naalaiku enakku leave venum", hint)).toBe(true);
    }
    // Tamil speech written in Malayalam script by mistake.
    expect(needsSmartDictation("നാളെ മീറ്റിംഗ്", null)).toBe(true);
    expect(needsSmartDictation("see you Friday", "tanglish")).toBe(true);
  });

  it("is on for any other language, in its own script or typed in Latin letters", () => {
    expect(needsSmartDictation("लॉगिन ठीक करो", null)).toBe(true);
    expect(needsSmartDictation("créer une page", null)).toBe(true);
    expect(needsSmartDictation("ek landing page banao", null)).toBe(true);
    expect(needsSmartDictation("naalaiku varen", null)).toBe(true);
  });

  it("is on for English that may be a prompt, with or without a command word", () => {
    expect(needsSmartDictation("Create a landing page with a pricing section", null)).toBe(true);
    expect(needsSmartDictation("I want the login page to be dark", "en-IN")).toBe(true);
    expect(needsSmartDictation("fix the login bug", null)).toBe(true);
  });

  it("leaves a few English words local and instant", () => {
    expect(needsSmartDictation("see you Friday", null)).toBe(false);
    expect(needsSmartDictation("I'll call you", null)).toBe(false);
    expect(needsSmartDictation("OK, thanks!", null)).toBe(false);
    expect(needsSmartDictation("12:30", null)).toBe(false);
    expect(needsSmartDictation("  ", "tanglish")).toBe(false);
  });
});
