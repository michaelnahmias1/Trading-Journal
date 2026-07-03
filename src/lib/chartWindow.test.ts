import { describe, expect, it } from "vitest";
import { barOnOrAfter, barOnOrBefore, trimToSessions } from "./chartWindow";

// 40 synthetic consecutive weekday-ish sessions (dates just need to be ordered).
const bars = Array.from({ length: 40 }, (_, i) => ({
  time: `2026-03-${String(i + 1).padStart(2, "0")}`,
}));

describe("bar snapping", () => {
  it("entry snaps forward to the next session (weekend entry date)", () => {
    expect(barOnOrAfter(bars, "2026-03-05")).toBe(4); // exact hit
    expect(barOnOrAfter([{ time: "2026-03-02" }, { time: "2026-03-04" }], "2026-03-03")).toBe(1);
    expect(barOnOrAfter(bars, "2027-01-01")).toBe(39); // beyond range → last
  });

  it("exit snaps backward to the previous session", () => {
    expect(barOnOrBefore([{ time: "2026-03-02" }, { time: "2026-03-04" }], "2026-03-03")).toBe(0);
    expect(barOnOrBefore(bars, "2025-01-01")).toBe(0); // before range → first
  });
});

describe("trimToSessions — 10 sessions before entry, 10 after exit", () => {
  it("closed trade: exactly pad sessions on each side when available", () => {
    const { window, entryIdx, exitIdx } = trimToSessions(bars, "2026-03-15", "2026-03-20", 10);
    // entry bar index 14, exit 19 → slice [4, 29] = 26 bars
    expect(window.length).toBe(26);
    expect(window[entryIdx].time).toBe("2026-03-15");
    expect(window[exitIdx!].time).toBe("2026-03-20");
    expect(entryIdx).toBe(10); // exactly 10 sessions before the entry bar
    expect(window.length - 1 - exitIdx!).toBe(10); // and 10 after the exit bar
  });

  it("clamps at the series edges instead of failing", () => {
    const { window, entryIdx } = trimToSessions(bars, "2026-03-02", "2026-03-38", 10);
    expect(window[0].time).toBe("2026-03-01"); // only 1 session exists before
    expect(entryIdx).toBe(1);
    expect(window[window.length - 1].time).toBe("2026-03-40");
  });

  it("open trade (no exit): window runs to the latest session", () => {
    const { window, exitIdx } = trimToSessions(bars, "2026-03-30", null, 10);
    expect(exitIdx).toBeNull();
    expect(window[window.length - 1].time).toBe("2026-03-40");
    expect(window[0].time).toBe("2026-03-20"); // 10 sessions before entry
  });

  it("empty series → empty window", () => {
    expect(trimToSessions([], "2026-01-01", null, 10).window).toEqual([]);
  });
});
