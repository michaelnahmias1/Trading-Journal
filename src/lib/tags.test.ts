import { describe, expect, it } from "vitest";
import { dedupeTagNames, normalizeTagName } from "./tags";

describe("normalizeTagName", () => {
  it("trims and collapses inner whitespace", () => {
    expect(normalizeTagName("  FOMO  ")).toBe("FOMO");
    expect(normalizeTagName("earnings   play")).toBe("earnings play");
    expect(normalizeTagName("   ")).toBe("");
  });
});

describe("dedupeTagNames", () => {
  it("dedupes case-insensitively, keeps first spelling and order", () => {
    expect(dedupeTagNames(["FOMO", "fomo", "News", "  news "])).toEqual(["FOMO", "News"]);
  });

  it("drops empty entries", () => {
    expect(dedupeTagNames(["", "  ", "revenge"])).toEqual(["revenge"]);
  });
});
