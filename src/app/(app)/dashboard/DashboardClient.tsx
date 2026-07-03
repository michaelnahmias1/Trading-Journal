"use client";

import dynamic from "next/dynamic";
import { useMemo } from "react";
import { PortfolioPanel } from "@/components/PortfolioPanel";
import { Scoreboard } from "@/components/Scoreboard";
import { TaxLine } from "@/components/TaxLine";
import { TimeframeToggle } from "@/components/TimeframeToggle";
import { useTimeframe } from "@/lib/useTimeframe";
import { useLiveQuotes } from "@/lib/useLiveQuotes";
import {
  computeStats,
  equityCurve,
  filterClosedByTimeframe,
  isClosed,
  portfolioValue,
  taxBalance,
} from "@/lib/calculations";
import type { Profile, Trade, TradeClose } from "@/lib/types";

// Charts are code-split so Recharts never blocks the dashboard's first paint;
// the placeholders match the final dimensions, so nothing shifts when they land.
const EquityCurveChart = dynamic(
  () => import("@/components/EquityCurveChart").then((m) => m.EquityCurveChart),
  { ssr: false, loading: () => <div className="h-64 animate-pulse rounded-lg bg-surface-2/50" /> }
);
const AllocationDonut = dynamic(
  () => import("@/components/AllocationDonut").then((m) => m.AllocationDonut),
  { ssr: false, loading: () => <div className="h-48 animate-pulse rounded-lg bg-surface-2/50" /> }
);

// All numbers derive from one filtered trade set, recomputed reactively when the
// global timeframe changes. Portfolio value is current STATE — timeframe-
// independent; everything else follows the toggle. Quotes + FX stream in from
// the client so the screen renders instantly.
export function DashboardClient({
  trades,
  profile,
  closes,
}: {
  trades: Trade[];
  profile: Profile;
  closes: TradeClose[];
}) {
  const [timeframe, setTimeframe] = useTimeframe("year");

  const closedAll = useMemo(() => trades.filter(isClosed), [trades]);
  const openAll = useMemo(() => trades.filter((t) => !isClosed(t)), [trades]);

  // Partial-close tranches grouped by trade — drives remaining quantity and the
  // realized-so-far that feeds the live portfolio value.
  const closesByTrade = useMemo(() => {
    const map: Record<string, TradeClose[]> = {};
    for (const c of closes) (map[c.trade_id] ??= []).push(c);
    return map;
  }, [closes]);

  const openSymbols = useMemo(() => openAll.map((t) => t.symbol), [openAll]);
  const { quotes, fxRate, fxAsOf, missingSymbols } = useLiveQuotes(openSymbols);

  const closed = useMemo(
    () => filterClosedByTimeframe(trades, timeframe),
    [trades, timeframe]
  );

  const stats = useMemo(() => computeStats(closed), [closed]);
  const tax = useMemo(() => taxBalance(closed), [closed]);
  const curve = useMemo(() => equityCurve(closed), [closed]);

  const portfolio = useMemo(
    () =>
      portfolioValue({
        initialCapitalUsd: profile.initial_capital_usd,
        initialCapitalIls: profile.initial_capital_ils,
        closedTrades: closedAll,
        openTrades: openAll,
        quotes,
        closesByTrade,
        // nativeUsd / nativeIls don't depend on FX; the converted totals are only
        // shown by PortfolioPanel when a real rate is available (fxRate != null).
        fxRate: fxRate ?? 0,
      }),
    [profile, closedAll, openAll, quotes, closesByTrade, fxRate]
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">לוח הבקרה</h1>
        <TimeframeToggle value={timeframe} onChange={setTimeframe} />
      </div>

      <PortfolioPanel
        value={portfolio}
        fxRate={fxRate}
        fxAsOf={fxAsOf}
        missingSymbols={missingSymbols}
      />

      <TaxLine balance={tax} trades={closed} />

      <div>
        <h2 className="text-sm uppercase tracking-wide text-muted mb-3">תוצאות (ברוטו)</h2>
        <Scoreboard stats={stats} />
      </div>

      {/* Allocation sits at the bottom, directly above the equity curve. */}
      <div className="bg-surface border border-border rounded-xl p-5">
        <h2 className="text-sm uppercase tracking-wide text-muted mb-3">פילוח ההון</h2>
        <AllocationDonut value={portfolio} fxRate={fxRate} />
      </div>

      <div className="bg-surface border border-border rounded-xl p-5">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm uppercase tracking-wide text-muted">עקומת הון</h2>
          <div className="flex items-center gap-4 text-xs text-muted">
            <span className="flex items-center gap-1">
              <span className="inline-block w-3 h-0.5 bg-accent" /> ברוטו
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block w-3 h-0.5 bg-pos" /> נטו
            </span>
          </div>
        </div>
        <EquityCurveChart data={curve} />
      </div>
    </div>
  );
}
