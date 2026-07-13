"use client";

import { useRouter } from "next/navigation";
import { useMemo } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { equityStats, type EquityPoint } from "@/lib/calculations";
import { formatMoney, formatPercent, pnlColor } from "@/lib/format";

// App palette (globals.css) — series wear brand hues, all TEXT wears ink tokens.
const ACCENT = "#4493f8"; // gross
const POS = "#3fb950"; // net
const NEG = "#f85149"; // drawdown
const GRID = "#26303f";
const AXIS_INK = "#8a97a8";
const SURFACE = "#131a26";

const TOOLTIP_STYLE = {
  background: "#1b2433",
  border: `1px solid ${GRID}`,
  borderRadius: 8,
  color: "#e6edf6",
} as const;

// Shared x-axis config so the main curve and the underwater chart below it line
// up pixel-for-pixel: same time scale, same domain, same left gutter.
const X_AXIS = {
  dataKey: "t" as const,
  type: "number" as const,
  scale: "time" as const,
  domain: ["dataMin", "dataMax"] as [string, string],
  tick: { fill: AXIS_INK, fontSize: 11 },
  stroke: GRID,
};
const Y_WIDTH = 70;
const MARGIN = { top: 8, right: 12, bottom: 0, left: 8 };

const fmtDate = (t: number) => new Date(t).toISOString().slice(5, 10);

type Row = EquityPoint & { t: number };

// A single headline number ("hero" form): a magnitude with a label, no plot.
function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="bg-surface-2/60 border border-border rounded-lg px-3 py-2">
      <div className="text-[11px] text-muted mb-0.5">{label}</div>
      <div className={`tnum text-sm font-semibold ${color ?? ""}`}>{value}</div>
    </div>
  );
}

function CurveTooltip({ active, payload }: { active?: boolean; payload?: { payload: Row }[] }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg text-xs px-3 py-2" style={TOOLTIP_STYLE}>
      <div className="text-muted mb-1">
        {p.date} · <span className="text-text">{p.symbol}</span>
        {p.isHighGross && <span className="text-accent"> · שיא חדש</span>}
      </div>
      <div className="flex justify-between gap-4">
        <span className="text-muted">ברוטו</span>
        <span className="tnum">{formatMoney(p.gross, "USD", { signed: true })}</span>
      </div>
      <div className="flex justify-between gap-4">
        <span className="text-muted">נטו</span>
        <span className="tnum">{formatMoney(p.net, "USD", { signed: true })}</span>
      </div>
      {p.drawdownGross < 0 && (
        <div className="flex justify-between gap-4">
          <span className="text-muted">מתחת לשיא</span>
          <span className="tnum">{formatMoney(p.drawdownGross, "USD", { signed: true })}</span>
        </div>
      )}
    </div>
  );
}

// Dot only on points that set a fresh gross high; every other point renders
// nothing. ≥8px marker with a 2px surface ring so it reads over the line.
function HighDot(props: { cx?: number; cy?: number; index?: number; payload?: Row }) {
  const { cx, cy, payload, index } = props;
  if (!payload?.isHighGross || cx == null || cy == null) return <g key={`nh-${index}`} />;
  return <circle key={`h-${index}`} cx={cx} cy={cy} r={4} fill={ACCENT} stroke={SURFACE} strokeWidth={2} />;
}

// Cumulative gross vs. net equity over a real TIME axis (spacing reflects the
// calendar, not the trade count), with new-equity-high markers and an underwater
// drawdown panel beneath. Clicking a point opens the trade behind it. The gap
// between the two lines is the running cost of friction (commissions + tax).
export function EquityCurveChart({ data }: { data: EquityPoint[] }) {
  const router = useRouter();

  const rows = useMemo<Row[]>(
    () => data.map((p) => ({ ...p, t: new Date(p.date).getTime() })),
    [data]
  );
  const stats = useMemo(() => equityStats(data), [data]);

  if (data.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center text-muted text-sm">
        אין עסקאות סגורות בטווח הזה.
      </div>
    );
  }

  const onPointClick = (state: { activePayload?: { payload: Row }[] }) => {
    const p = state?.activePayload?.[0]?.payload;
    if (p?.tradeId) router.push(`/trades/${p.tradeId}`);
  };

  return (
    <div className="space-y-3">
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Stat
            label="רווח התקופה (ברוטו)"
            value={formatMoney(stats.finalGross, "USD", { signed: true })}
            color={pnlColor(stats.finalGross)}
          />
          <Stat label="שיא (ברוטו)" value={formatMoney(stats.peak, "USD")} />
          <Stat
            label="דְרַואודָאון מקסימלי"
            value={
              stats.maxDrawdownPct == null
                ? formatMoney(stats.maxDrawdown, "USD")
                : `${formatMoney(stats.maxDrawdown, "USD")} · ${formatPercent(Math.abs(stats.maxDrawdownPct))}`
            }
            color={stats.maxDrawdown < 0 ? "text-neg" : undefined}
          />
          <Stat
            label="דְרַואודָאון נוכחי"
            value={
              stats.currentDrawdown === 0
                ? "בשיא"
                : stats.currentDrawdownPct == null
                  ? formatMoney(stats.currentDrawdown, "USD")
                  : `${formatMoney(stats.currentDrawdown, "USD")} · ${formatPercent(Math.abs(stats.currentDrawdownPct))}`
            }
            color={stats.currentDrawdown < 0 ? "text-neg" : "text-pos"}
          />
        </div>
      )}

      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={MARGIN} onClick={onPointClick}>
            <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
            <XAxis {...X_AXIS} tickFormatter={fmtDate} />
            <YAxis
              tick={{ fill: AXIS_INK, fontSize: 11 }}
              tickFormatter={(v: number) => formatMoney(v)}
              width={Y_WIDTH}
              stroke={GRID}
            />
            <Tooltip content={<CurveTooltip />} />
            <Line
              type="monotone"
              dataKey="gross"
              name="ברוטו"
              stroke={ACCENT}
              strokeWidth={2}
              dot={<HighDot />}
              activeDot={{ r: 4 }}
            />
            <Line
              type="monotone"
              dataKey="net"
              name="נטו"
              stroke={POS}
              strokeWidth={2}
              strokeDasharray="4 3"
              dot={false}
              activeDot={{ r: 4 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Underwater panel — how far below the running peak the curve sits, over
          the SAME time axis. A separate chart (not a second y-axis) per the
          one-axis rule. Flat at zero while making new highs. */}
      <div>
        <div className="text-[11px] text-muted mb-1">ירידה מהשיא (דְרַואודָאון · ברוטו)</div>
        <div className="h-20">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={rows} margin={MARGIN}>
              <defs>
                <linearGradient id="ddFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={NEG} stopOpacity={0.05} />
                  <stop offset="100%" stopColor={NEG} stopOpacity={0.35} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
              <XAxis {...X_AXIS} tickFormatter={fmtDate} />
              <YAxis
                tick={{ fill: AXIS_INK, fontSize: 11 }}
                tickFormatter={(v: number) => formatMoney(v)}
                width={Y_WIDTH}
                stroke={GRID}
                domain={["dataMin", 0]}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(t: number) => new Date(t).toISOString().slice(0, 10)}
                formatter={(v: number) => [formatMoney(v, "USD", { signed: true }), "מתחת לשיא"]}
              />
              <Area
                type="monotone"
                dataKey="drawdownGross"
                stroke={NEG}
                strokeWidth={1.5}
                fill="url(#ddFill)"
                dot={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <p className="text-[11px] text-muted">
        ציר הזמן לפי תאריך · נקודה = שיא הון חדש · לחיצה על נקודה פותחת את העסקה.
      </p>
    </div>
  );
}
