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

  it("is on for English that may be a prompt", () => {
    expect(needsSmartDictation("Create a landing page with a pricing section", null)).toBe(true);
    expect(needsSmartDictation("please fix the login bug in the app", "en-IN")).toBe(true);
  });

  it("leaves plain English dictation local and instant", () => {
    expect(needsSmartDictation("I'll be at the office by ten tomorrow", null)).toBe(false);
    expect(needsSmartDictation("Illa is a name", null)).toBe(false);
    expect(needsSmartDictation("write it down", null)).toBe(false);
    expect(needsSmartDictation("  ", "tanglish")).toBe(false);
  });
});
