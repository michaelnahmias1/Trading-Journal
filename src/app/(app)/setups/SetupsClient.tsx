"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { Scoreboard } from "@/components/Scoreboard";
import { TimeframeToggle } from "@/components/TimeframeToggle";
import { computeStats, equityCurve, filterClosedByTimeframe } from "@/lib/calculations";
import { useTimeframe } from "@/lib/useTimeframe";
import type { Strategy, Tag, Trade, TradeTag } from "@/lib/types";

// Code-split Recharts off this route's first load (same as the dashboard);
// the placeholder matches the chart's final height so nothing shifts.
const EquityCurveChart = dynamic(
  () => import("@/components/EquityCurveChart").then((m) => m.EquityCurveChart),
  { ssr: false, loading: () => <div className="h-64 animate-pulse rounded-lg bg-surface-2/50" /> }
);

const UNASSIGNED = "__unassigned__";

// One setup at a time — the same view as the dashboard, but scoped to a single
// selected setup. Pick which one from the dropdown; everything below recomputes.
// Tags get the same treatment further down: they are the SECONDARY, behavioral
// breakdown (the analytical lens lives here, not on the trades list).
export function SetupsClient({
  trades,
  strategies,
  tags = [],
  tradeTags = [],
}: {
  trades: Trade[];
  strategies: Strategy[];
  tags?: Tag[];
  tradeTags?: TradeTag[];
}) {
  const [timeframe, setTimeframe] = useTimeframe("year");

  // Which setups actually have trades, so the picker only offers real options.
  const hasUnassigned = useMemo(
    () => trades.some((t) => t.strategy_id == null),
    [trades]
  );

  const options = useMemo(() => {
    const opts = strategies.map((s) => ({ value: s.id, label: s.name }));
    if (hasUnassigned) opts.push({ value: UNASSIGNED, label: "ללא שיוך" });
    return opts;
  }, [strategies, hasUnassigned]);

  const [selected, setSelected] = useState<string>(options[0]?.value ?? "");

  const selectedLabel =
    options.find((o) => o.value === selected)?.label ?? "";

  const closed = useMemo(() => {
    const inWindow = filterClosedByTimeframe(trades, timeframe);
    return inWindow.filter((t) =>
      selected === UNASSIGNED ? t.strategy_id == null : t.strategy_id === selected
    );
  }, [trades, timeframe, selected]);

  const stats = useMemo(() => computeStats(closed), [closed]);
  const curve = useMemo(() => equityCurve(closed), [closed]);

  // ── Per-tag breakdown — same computation style as the per-setup block: the
  // tag-filtered closed set feeds the SAME pure stats function, respecting the
  // one global timeframe. No new money math.
  const [selectedTag, setSelectedTag] = useState<string>(tags[0]?.id ?? "");
  const tradeIdsByTag = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    for (const tt of tradeTags) (map[tt.tag_id] ??= new Set()).add(tt.trade_id);
    return map;
  }, [tradeTags]);
  const tagClosed = useMemo(() => {
    if (!selectedTag) return [];
    const ids = tradeIdsByTag[selectedTag] ?? new Set<string>();
    return filterClosedByTimeframe(trades, timeframe).filter((t) => ids.has(t.id));
  }, [selectedTag, tradeIdsByTag, trades, timeframe]);
  const tagStats = useMemo(() => computeStats(tagClosed), [tagClosed]);
  const tagCurve = useMemo(() => equityCurve(tagClosed), [tagClosed]);
  const selectedTagName = tags.find((t) => t.id === selectedTag)?.name ?? "";

  const curveLegend = (
    <div className="flex items-center gap-4 text-xs text-muted">
      <span className="flex items-center gap-1">
        <span className="inline-block w-3 h-0.5 bg-accent" /> ברוטו
      </span>
      <span className="flex items-center gap-1">
        <span className="inline-block w-3 h-0.5 bg-pos" /> נטו
      </span>
    </div>
  );

  const tagSection =
    tags.length === 0 ? null : (
      <div className="space-y-4 pt-4 border-t border-border">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">לפי תגית</h2>
          <select
            value={selectedTag}
            onChange={(e) => setSelectedTag(e.target.value)}
            className="bg-surface-2 border border-border rounded-md px-3 py-1.5 text-sm outline-none focus:border-accent"
          >
            {tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <p className="text-muted text-sm">
          עסקאות סגורות עם התגית <span className="text-text">{selectedTagName}</span> בטווח
          הנבחר — לחילוץ הלקח מאחורי ההתנהגות.
        </p>
        <Scoreboard stats={tagStats} />
        <div className="bg-surface border border-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm uppercase tracking-wide text-muted">עקומת הון</h2>
            {curveLegend}
          </div>
          <EquityCurveChart data={tagCurve} />
        </div>
      </div>
    );

  if (options.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">לפי סטאפ</h1>
          {tags.length > 0 && <TimeframeToggle value={timeframe} onChange={setTimeframe} />}
        </div>
        <p className="text-muted text-sm">
          עדיין אין סטאפים. אפשר להוסיף אותם במסך ההגדרות, ואז לתייג את העסקאות.
        </p>
        {tagSection}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">לפי סטאפ</h1>
          <select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            className="bg-surface-2 border border-border rounded-md px-3 py-1.5 text-sm outline-none focus:border-accent"
          >
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <TimeframeToggle value={timeframe} onChange={setTimeframe} />
      </div>

      <p className="text-muted text-sm">
        כל הנתונים כאן מסוננים לסטאפ <span className="text-text">{selectedLabel}</span> בלבד —
        כך אפשר לראות איפה היתרון ואיפה הדליפה.
      </p>

      <Scoreboard stats={stats} />

      <div className="bg-surface border border-border rounded-xl p-5">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm uppercase tracking-wide text-muted">עקומת הון</h2>
          {curveLegend}
        </div>
        <EquityCurveChart data={curve} />
      </div>

      {tagSection}
    </div>
  );
}
