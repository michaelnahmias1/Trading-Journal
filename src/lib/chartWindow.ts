// Pure helpers for the trade chart's session window — kept out of the React
// component so the trimming/snapping rules are unit-testable without touching
// the chart library or the network.

export interface DailyBarLike {
  time: string; // 'YYYY-MM-DD'
}

/** Index of the first bar on/after the date (entries snap FORWARD). */
export function barOnOrAfter(bars: DailyBarLike[], date: string): number {
  const i = bars.findIndex((b) => b.time >= date);
  return i === -1 ? bars.length - 1 : i;
}

/** Index of the last bar on/before the date (exits snap BACKWARD). */
export function barOnOrBefore(bars: DailyBarLike[], date: string): number {
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i].time <= date) return i;
  return 0;
}

/**
 * Trim a calendar-padded series to the trade's window: `padBefore` TRADING
 * SESSIONS before the entry bar through `padAfter` sessions after the exit bar
 * (open trades pass exitDate = null → through the latest bar). Also returns
 * the snapped entry/exit bar indices INTO THE TRIMMED ARRAY for marker
 * placement.
 */
export function trimToSessions<T extends DailyBarLike>(
  bars: T[],
  entryDate: string,
  exitDate: string | null,
  padBefore: number,
  padAfter: number = padBefore
): { window: T[]; entryIdx: number; exitIdx: number | null } {
  if (bars.length === 0) return { window: [], entryIdx: 0, exitIdx: null };
  const entryIdx = barOnOrAfter(bars, entryDate);
  const exitIdx = exitDate != null ? barOnOrBefore(bars, exitDate) : bars.length - 1;
  const start = Math.max(0, entryIdx - padBefore);
  const end = Math.min(bars.length - 1, Math.max(entryIdx, exitIdx) + padAfter);
  return {
    window: bars.slice(start, end + 1),
    entryIdx: entryIdx - start,
    exitIdx: exitDate != null ? exitIdx - start : null,
  };
}
