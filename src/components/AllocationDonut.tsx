"use client";

import { useMemo } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { PortfolioValue } from "@/lib/calculations";
import { formatMoney, formatPercent } from "@/lib/format";

// Allocation of the account's capital by ENTRY COST BASIS — deliberately not
// live market value, so the picture only moves when positions are opened or
// closed, never with price. The numbers come from the SAME portfolio
// decomposition the panel above uses (portfolioValue), so the two can never
// disagree.
//
// Slices: Cash · Invested (long, at entry cost) · Short exposure (entry
// notional — its own slice because shorts don't consume cash; folding them
// into cash % would be dishonest).
//
// Palette validated (CVD/contrast on the dark surface) — cash purple, long
// blue (the app accent), short amber. Identity never rides on color alone:
// the legend carries labels + percentages.
const SLICE_COLORS = {
  cash: "#8a63d2",
  long: "#4493f8",
  short: "#b08800",
} as const;

interface Slice {
  key: keyof typeof SLICE_COLORS;
  label: string;
  /** Combined value used for the percentage (single-currency basis). */
  value: number;
  /** Underlying amounts for the tooltip, expressed in both currencies. */
  usd: number | null;
  ils: number | null;
}

function SliceTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: Slice }[];
}) {
  if (!active || !payload?.length) return null;
  const s = payload[0].payload;
  return (
    <div className="bg-surface-2 border border-border rounded-lg px-3 py-2 text-xs space-y-1">
      <div className="font-medium">{s.label}</div>
      {s.usd != null && <div className="tnum">{formatMoney(s.usd, "USD")}</div>}
      {s.ils != null && <div className="tnum">{formatMoney(s.ils, "ILS")}</div>}
    </div>
  );
}

export function AllocationDonut({
  value,
  fxRate,
}: {
  value: PortfolioValue;
  fxRate: number | null;
}) {
  const fx = fxRate != null && fxRate > 0 ? fxRate : null;

  const { slices, note } = useMemo(() => {
    const parts = [
      { key: "cash" as const, label: "מזומן", usd: value.cashUsd, ils: value.cashIls },
      {
        key: "long" as const,
        label: "מושקע (לונג)",
        usd: value.openCostUsd,
        ils: value.openCostIls,
      },
      {
        key: "short" as const,
        label: "חשיפת שורט",
        usd: value.shortExposureUsd,
        ils: value.shortExposureIls,
      },
    ];

    const hasIls = parts.some((p) => p.ils !== 0);
    const hasUsd = parts.some((p) => p.usd !== 0);

    // Percentages need a single-currency basis. With a live FX rate we combine;
    // without one we can still be honest when only one currency is in play.
    // Mixed currencies with no rate → no donut (we never invent a conversion).
    let combine: ((usd: number, ils: number) => number) | null = null;
    if (fx) combine = (usd, ils) => usd + ils / fx;
    else if (!hasIls) combine = (usd) => usd;
    else if (!hasUsd) combine = (_usd, ils) => ils;
    if (!combine) {
      return { slices: null, note: "שער דולר/שקל לא זמין — אין נתונים להצגת הפילוח." };
    }

    const raw: Slice[] = parts.map((p) => ({
      key: p.key,
      label: p.label,
      value: combine(p.usd, p.ils),
      // Per-slice amounts in both currencies (like the rest of the dashboard);
      // without FX only the native side is shown.
      usd: fx ? p.usd + p.ils / fx : !hasIls ? p.usd : null,
      ils: fx ? p.ils + p.usd * fx : !hasUsd ? p.ils : null,
    }));

    // A donut cannot honestly show a negative slice (cash can go negative if
    // open long cost exceeds capital). Say so instead of clamping silently.
    if (raw.some((s) => s.value < -1e-9)) {
      return {
        slices: null,
        note: "המזומן שלילי (עלות הפוזיציות עולה על ההון) — פילוח באחוזים אינו מוגדר.",
      };
    }

    const nonZero = raw.filter((s) => s.value > 1e-9);
    if (nonZero.length === 0) {
      return { slices: null, note: "אין הון בתיק עדיין. הגדירו הון התחלתי במסך ההגדרות." };
    }
    return { slices: nonZero, note: null };
  }, [value, fx]);

  if (!slices) {
    return (
      <div className="h-48 flex items-center justify-center text-muted text-sm text-center px-6">
        {note}
      </div>
    );
  }

  const total = slices.reduce((s, x) => s + x.value, 0);

  return (
    <div className="flex flex-col sm:flex-row items-center gap-4">
      <div className="h-48 w-48 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="label"
              innerRadius="62%"
              outerRadius="95%"
              paddingAngle={slices.length > 1 ? 2 : 0}
              stroke="var(--surface)"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {slices.map((s) => (
                <Cell key={s.key} fill={SLICE_COLORS[s.key]} />
              ))}
            </Pie>
            <Tooltip content={<SliceTooltip />} />
          </PieChart>
        </ResponsiveContainer>
      </div>

      {/* Legend: identity + percentage in text, never color alone. */}
      <div className="flex-1 w-full space-y-2 text-sm">
        {slices.map((s) => (
          <div key={s.key} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <span
                className="inline-block w-2.5 h-2.5 rounded-full"
                style={{ background: SLICE_COLORS[s.key] }}
              />
              {s.label}
            </span>
            <span className="flex items-baseline gap-3">
              {s.usd != null && (
                <span className="text-muted text-xs tnum hidden sm:inline">
                  {formatMoney(s.usd, "USD")}
                </span>
              )}
              <span className="tnum font-medium">{formatPercent(s.value / total)}</span>
            </span>
          </div>
        ))}
        <p className="text-muted text-xs pt-1">
          לפי עלות כניסה — הפילוח משתנה רק בפתיחה/סגירה של פוזיציות, לא עם המחיר. הקשה על
          פרוסה מציגה את הסכום בדולרים ובשקלים.
        </p>
      </div>
    </div>
  );
}
