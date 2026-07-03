"use client";

import { useEffect, useRef, useState } from "react";
import {
  BarSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  LineStyle,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { barOnOrBefore, trimToSessions } from "@/lib/chartWindow";
import type { Trade, TradeClose } from "@/lib/types";

// Daily price chart of a trade's lifetime — TradingView Lightweight Charts v5.
// The exact look is a product requirement: OHLC BAR series (not candles),
// uniformly BLACK bars on a WHITE background, near-invisible grid, and the
// library's attribution logo left visible (license). Entry/exit arrows are
// placed by the app from the trade's own dates/prices via createSeriesMarkers
// (v5 marker API), with thin price lines at the exact average entry/exit
// levels (the arrow anchors to the bar, the line marks the price).
//
// Window: 10 trading SESSIONS before the entry bar through 10 after the exit
// bar (open trades: through the latest session). We fetch a calendar-padded
// range from /api/history and trim to sessions here.
//
// Data comes from the server-side /api/history route (Yahoo, keyless) — on
// failure we show "אין נתונים", never fabricated bars.

interface Bar {
  time: string; // 'YYYY-MM-DD'
  open: number;
  high: number;
  low: number;
  close: number;
}

const HEIGHT = 320; // fixed so loading → chart never shifts the layout
const SESSIONS_PAD = 10;
// ~10 trading sessions ≈ 14 calendar days; pad generously for holidays.
const CALENDAR_PAD_DAYS = 30;

const BUY_COLOR = "#1a7f37"; // dark green — readable on the white surface
const SELL_COLOR = "#cf222e"; // dark red

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function TradeChart({ trade, closes }: { trade: Trade; closes: TradeClose[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [bars, setBars] = useState<Bar[] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "empty">("loading");

  const symbol = trade.symbol.toUpperCase(); // normalized everywhere
  const isClosed = trade.exit_price != null && trade.exit_date != null;
  const today = new Date().toISOString().slice(0, 10);
  const from = addDays(trade.entry_date, -CALENDAR_PAD_DAYS);
  const to = isClosed ? addDays(trade.exit_date!, CALENDAR_PAD_DAYS) : today;

  useEffect(() => {
    const ctrl = new AbortController();
    setState("loading");
    fetch(
      `/api/history?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}`,
      { signal: ctrl.signal }
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const { bars } = (await res.json()) as { bars: Bar[] };
        if (!Array.isArray(bars) || bars.length === 0) throw new Error("empty");
        setBars(bars);
        setState("ready");
      })
      .catch((e: unknown) => {
        if ((e as Error)?.name !== "AbortError") setState("empty");
      });
    return () => ctrl.abort();
  }, [symbol, from, to]);

  useEffect(() => {
    if (state !== "ready" || !bars || !containerRef.current) return;

    // Trim the padded fetch to exactly N SESSIONS around the trade (pure,
    // unit-tested helper) and get the snapped entry/exit bars for markers.
    const { window, entryIdx, exitIdx } = trimToSessions(
      bars,
      trade.entry_date,
      isClosed ? trade.exit_date : null,
      SESSIONS_PAD
    );
    if (window.length === 0) {
      setState("empty");
      return;
    }

    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#ffffff" },
        textColor: "#000000",
        attributionLogo: true, // license requirement — keep visible
      },
      grid: {
        vertLines: { color: "rgba(0, 0, 0, 0.06)" },
        horzLines: { color: "rgba(0, 0, 0, 0.06)" },
      },
      rightPriceScale: { borderColor: "rgba(0, 0, 0, 0.25)" },
      timeScale: { borderColor: "rgba(0, 0, 0, 0.25)" },
    });

    // The classic TradingView BAR look: both directions solid black.
    const series = chart.addSeries(BarSeries, {
      upColor: "#000000",
      downColor: "#000000",
    });
    series.setData(window.map((b) => ({ ...b, time: b.time as Time })));

    // Arrows read by ACTION so shorts make sense: buy = green up-arrow below
    // the bar, sell = red down-arrow above it. Long: entry buy → exit sell;
    // short: entry sell → exit buy.
    const long = trade.direction === "long";
    const buyMarker = (time: string, text: string, size: number): SeriesMarker<Time> => ({
      time: time as Time,
      position: "belowBar",
      shape: "arrowUp",
      color: BUY_COLOR,
      text,
      size,
    });
    const sellMarker = (time: string, text: string, size: number): SeriesMarker<Time> => ({
      time: time as Time,
      position: "aboveBar",
      shape: "arrowDown",
      color: SELL_COLOR,
      text,
      size,
    });

    const entryTime = window[entryIdx].time;
    const exitTime = exitIdx != null ? window[exitIdx].time : null;
    const markers: SeriesMarker<Time>[] = [
      long ? buyMarker(entryTime, "כניסה", 2) : sellMarker(entryTime, "כניסה", 2),
    ];

    // Partial closes: smaller markers so scaling-out is visible. A tranche
    // landing on the exit bar itself is covered by the exit marker.
    const seen = new Set<string>();
    for (const c of closes) {
      const t = window[barOnOrBefore(window, c.close_date)].time;
      if (t === exitTime || t === entryTime || seen.has(t)) continue;
      seen.add(t);
      markers.push(long ? sellMarker(t, "מימוש", 1) : buyMarker(t, "מימוש", 1));
    }
    if (exitTime) {
      markers.push(long ? sellMarker(exitTime, "יציאה", 2) : buyMarker(exitTime, "יציאה", 2));
    }
    markers.sort((a, b) => String(a.time).localeCompare(String(b.time)));
    // v5 API: markers are created via createSeriesMarkers, not series.setMarkers.
    createSeriesMarkers(series, markers);

    // Thin price lines at the exact average entry/exit — the arrows anchor to
    // the bar, the lines mark the precise levels.
    series.createPriceLine({
      price: trade.entry_price,
      color: long ? BUY_COLOR : SELL_COLOR,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: "",
    });
    if (isClosed && trade.exit_price != null) {
      series.createPriceLine({
        price: trade.exit_price,
        color: long ? SELL_COLOR : BUY_COLOR,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: "",
      });
    }

    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [state, bars, trade, closes, isClosed]);

  if (state === "empty") {
    return (
      <div
        className="flex items-center justify-center text-muted text-sm"
        style={{ height: HEIGHT }}
      >
        אין נתונים
      </div>
    );
  }

  return (
    <div dir="ltr" className="relative" style={{ height: HEIGHT }}>
      {state === "loading" && (
        <div className="absolute inset-0 animate-pulse rounded-lg bg-surface-2/50" />
      )}
      {/* White canvas by spec — black bars on white, regardless of app theme. */}
      <div
        ref={containerRef}
        className="h-full w-full rounded-lg overflow-hidden"
        style={{ background: state === "ready" ? "#ffffff" : undefined }}
      />
    </div>
  );
}
