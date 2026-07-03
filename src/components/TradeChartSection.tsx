"use client";

import dynamic from "next/dynamic";
import type { Trade, TradeClose } from "@/lib/types";

// Client boundary that lazy-loads the chart (and the ~45KB lightweight-charts
// library) only on the trade-detail screen — it never ships to other routes.
// The placeholder matches the chart's fixed height so nothing shifts.
const TradeChart = dynamic(() => import("./TradeChart").then((m) => m.TradeChart), {
  ssr: false,
  loading: () => <div className="animate-pulse rounded-lg bg-surface-2/50" style={{ height: 320 }} />,
});

export function TradeChartSection({ trade, closes }: { trade: Trade; closes: TradeClose[] }) {
  return (
    <div className="bg-surface border border-border rounded-xl p-5">
      <h2 className="text-sm uppercase tracking-wide text-muted mb-3">
        גרף העסקה — {trade.symbol.toUpperCase()}
      </h2>
      <TradeChart trade={trade} closes={closes} />
    </div>
  );
}
