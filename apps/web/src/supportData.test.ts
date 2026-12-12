import { describe, expect, it } from "vitest";
import { countNew, detailLine, supportQuery, type SupportMessage } from "./supportData";

const m = (over: Partial<SupportMessage> = {}): SupportMessage => ({
  id: "1",
  at: "2026-12-12T10:00:00.000Z",
  email: "a@x.com",
  type: "problem",
  status: "new",
  message: "Mic stops",
  appVersion: "0.1.0",
  platform: "android",
  osVersion: "Android 16",
  device: "vivo V2420",
  lastProblem: null,
  ...over,
});

describe("detailLine", () => {
  it("joins the details that were sent", () => {
    expect(detailLine(m())).toBe("Sayvox 0.1.0 · Android · Android 16 · vivo V2420");
  });

  it("leaves out missing ones", () => {
    expect(detailLine(m({ osVersion: null, device: null, platform: "windows" }))).toBe(
      "Sayvox 0.1.0 · Windows",
    );
  });
});

describe("supportQuery", () => {
  it("adds only the filters that are set", () => {
    expect(supportQuery("", "")).toBe("");
    expect(supportQuery("feature", "")).toBe("?type=feature");
    expect(supportQuery("problem", "new")).toBe("?type=problem&status=new");
  });
});

describe("countNew", () => {
  it("counts messages nobody has looked at", () => {
    expect(countNew([m(), m({ status: "seen" }), m({ status: "new" })])).toBe(2);
  });
});
