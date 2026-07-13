import Link from "next/link";
import { notFound } from "next/navigation";
import {
  captureEfficiency,
  closedQuantity,
  grossPnl,
  isClosed,
  maxFavorableGross,
  netPnl,
  rMultiple,
  riskAmount,
  taxableBase,
  totalCommissions,
} from "@/lib/calculations";
import { getStrategies, getTags, getTrade, getTradeCloses, getTradeTags } from "@/lib/data";
import { formatMoney, formatNumber, formatPercent, pnlColor } from "@/lib/format";
import { TradeChartSection } from "@/components/TradeChartSection";
import type { Currency } from "@/lib/types";
import { EditTradeButton } from "./EditTradeButton";
import { OpenTradePanel } from "./OpenTradePanel";

export const dynamic = "force-dynamic";

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="flex justify-between py-2 border-b border-border/60 last:border-0">
      <span className="text-muted text-sm">{label}</span>
      <span className={`tnum text-sm ${color ?? ""}`}>{value}</span>
    </div>
  );
}

export default async function TradeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [trade, strategies, closes, allTags, tradeTagLinks] = await Promise.all([
    getTrade(id),
    getStrategies(),
    getTradeCloses(id),
    getTags(),
    getTradeTags(id),
  ]);
  if (!trade) notFound();

  const tradeTagNames = tradeTagLinks
    .map((tt) => allTags.find((t) => t.id === tt.tag_id)?.name)
    .filter((n): n is string => n != null)
    .sort((a, b) => a.localeCompare(b));

  const ccy = trade.native_currency as Currency;
  const closed = isClosed(trade);
  const remaining = trade.quantity - closedQuantity(closes);
  const gross = grossPnl(trade);
  const net = netPnl(trade);
  const base = taxableBase(trade);
  const commissions = totalCommissions(trade);
  const risk = riskAmount(trade);
  const r = rMultiple(trade);
  // Max favorable excursion: the best gross the trade ever showed, and how much
  // of it was actually captured. Both null unless a peak price was recorded.
  const maxGross = maxFavorableGross(trade);
  const capture = captureEfficiency(trade);
  const setup = trade.strategy_id
    ? strategies.find((s) => s.id === trade.strategy_id)?.name
    : null;

  // Planned reward:risk — how much you aimed to make per unit of risk, set BEFORE
  // the trade (target vs. stop). Compare it against the R actually achieved (`r`).
  const plannedRR =
    trade.stop_loss != null && trade.target_price != null
      ? Math.abs(trade.target_price - trade.entry_price) /
        Math.abs(trade.entry_price - trade.stop_loss)
      : null;

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-center gap-2 text-sm text-muted">
        <Link href="/trades" className="hover:text-text">
          → חזרה לעסקאות
        </Link>
      </div>

      <div className="flex items-baseline gap-3">
        <h1 className="text-2xl font-semibold">{trade.symbol}</h1>
        <span className="text-muted">{trade.direction === "long" ? "לונג" : "שורט"}</span>
        <span className="text-muted">{ccy}</span>
        <span
          className={`text-xs px-2 py-0.5 rounded-full border ${
            closed ? "border-border text-muted" : "border-accent text-accent"
          }`}
        >
          {closed ? "סגורה" : "פתוחה"}
        </span>
        {setup && <span className="text-muted text-sm">· {setup}</span>}
      </div>

      {tradeTagNames.length > 0 && (
        <div className="flex flex-wrap gap-1.5 -mt-3">
          {tradeTagNames.map((name) => (
            <span
              key={name}
              className="inline-block bg-surface-2 border border-border rounded-full px-2 py-0.5 text-xs text-muted"
            >
              {name}
            </span>
          ))}
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-4">
        {/* Result: gross and net side by side. Gross is always visible. */}
        <div className="bg-surface border border-border rounded-xl p-5">
          <h2 className="text-sm uppercase tracking-wide text-muted mb-3">תוצאה</h2>
          {closed ? (
            <>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-muted text-sm">רווח/הפסד ברוטו</span>
                <span className={`text-2xl font-semibold tnum ${pnlColor(gross ?? 0)}`}>
                  {formatMoney(gross ?? 0, ccy, { signed: true })}
                </span>
              </div>
              <Row
                label={`עמלות (2 × ${formatMoney(trade.commission_per_side, ccy)})`}
                value={`− ${formatMoney(commissions, ccy)}`}
              />
              <Row
                label="בסיס למס (ברוטו − עמלות)"
                value={formatMoney(base ?? 0, ccy, { signed: true })}
              />
              <Row
                label="הפרשה למס (25% מהבסיס)"
                value={formatMoney((base ?? 0) * 0.25, ccy, { signed: true })}
              />
              <div className="flex items-baseline justify-between mt-3 pt-3 border-t border-border">
                <span className="text-muted text-sm">רווח/הפסד נטו</span>
                <span className={`text-2xl font-semibold tnum ${pnlColor(net ?? 0)}`}>
                  {formatMoney(net ?? 0, ccy, { signed: true })}
                </span>
              </div>

              {/* Max favorable excursion — the peak gross the trade ever showed,
                  and how much of it the exit actually captured. Trade-management
                  feedback: a low capture on a big peak means money left behind. */}
              {maxGross != null && (
                <div className="mt-3 pt-3 border-t border-border">
                  <Row
                    label="רווח מקסימלי (שיא ברוטו)"
                    value={formatMoney(maxGross, ccy, { signed: true })}
                    color={pnlColor(maxGross)}
                  />
                  {capture != null ? (
                    <Row
                      label="מיצוי העסקה (מהשיא)"
                      value={formatPercent(Math.min(capture, 1))}
                      color={pnlColor(capture)}
                    />
                  ) : (
                    maxGross <= 0 && (
                      <p className="text-muted text-xs mt-1">
                        השיא לא היה ברווח — אין פוטנציאל למדוד מולו מיצוי.
                      </p>
                    )
                  )}
                </div>
              )}
            </>
          ) : (
            <OpenTradePanel trade={trade} closes={closes} />
          )}
        </div>

        {/* Plan vs. actual — the journal's discipline check: what you intended
            (stop, target, planned risk/reward) against what actually happened. */}
        <div className="bg-surface border border-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm uppercase tracking-wide text-muted">תכנון מול ביצוע</h2>
            <EditTradeButton
              trade={trade}
              strategies={strategies}
              allTags={allTags}
              initialTagNames={tradeTagNames}
            />
          </div>

          {/* The plan — set before the trade. */}
          <h3 className="text-xs text-muted mb-1">התכנון</h3>
          <Row
            label="סטופ לוס"
            value={trade.stop_loss == null ? "—" : formatMoney(trade.stop_loss, ccy)}
          />
          <Row
            label="מחיר יעד"
            value={trade.target_price == null ? "—" : formatMoney(trade.target_price, ccy)}
          />
          <Row label="סיכון מתוכנן" value={risk == null ? "—" : formatMoney(risk, ccy)} />
          <Row
            label="יחס סיכון/סיכוי מתוכנן"
            value={plannedRR == null ? "—" : `${formatNumber(plannedRR, 2)}R`}
          />

          {/* The execution — what actually happened. */}
          <h3 className="text-xs text-muted mt-4 mb-1">הביצוע</h3>
          <Row label="כניסה" value={`${formatMoney(trade.entry_price, ccy)} · ${trade.entry_date}`} />
          <Row
            label="כמות"
            value={
              closed || remaining >= trade.quantity
                ? formatNumber(trade.quantity, 0)
                : `${formatNumber(remaining, 0)} (${formatNumber(trade.quantity, 0)})`
            }
          />
          {closed ? (
            <>
              <Row
                label={closes.length > 1 ? "יציאה (ממוצע משוקלל)" : "יציאה"}
                value={`${formatMoney(trade.exit_price ?? 0, ccy)} · ${trade.exit_date ?? "—"}`}
              />
              <Row
                label="R שהושג בפועל"
                value={r == null ? "—" : `${formatNumber(r, 2)}R`}
                color={r == null ? undefined : pnlColor(r)}
              />
            </>
          ) : (
            <Row label="יציאה" value="— (עסקה פתוחה)" />
          )}

          {(trade.stop_loss == null || trade.target_price == null) && (
            <p className="text-muted text-xs mt-3">
              חסרים שדות תכנון. לחצו על «עריכה» כדי למלא סטופ לוס ומחיר יעד — כך יחושב יחס
              הסיכון/סיכוי וה־R בפועל.
            </p>
          )}
        </div>
      </div>

      <TradeChartSection trade={trade} closes={closes} />

      {closes.length > 0 && (
        <div className="bg-surface border border-border rounded-xl p-5">
          <h2 className="text-sm uppercase tracking-wide text-muted mb-3">
            מימושים {closed ? "" : `· נותרו ${formatNumber(remaining, 0)} מתוך ${formatNumber(trade.quantity, 0)}`}
          </h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-muted text-xs uppercase tracking-wide border-b border-border">
                <th className="text-start font-medium py-2">תאריך</th>
                <th className="text-end font-medium py-2">כמות</th>
                <th className="text-end font-medium py-2">מחיר</th>
                <th className="text-end font-medium py-2">עמלה</th>
              </tr>
            </thead>
            <tbody>
              {closes.map((c) => (
                <tr key={c.id} className="border-b border-border/60 last:border-0">
                  <td className="py-2 text-muted">{c.close_date}</td>
                  <td className="py-2 text-end tnum">{formatNumber(c.quantity, 0)}</td>
                  <td className="py-2 text-end tnum">{formatMoney(c.close_price, ccy)}</td>
                  <td className="py-2 text-end tnum">{formatMoney(c.commission, ccy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {trade.notes && (
        <div className="bg-surface border border-border rounded-xl p-5">
          <h2 className="text-sm uppercase tracking-wide text-muted mb-2">הערות ברגע הכניסה</h2>
          <p className="text-sm whitespace-pre-wrap">{trade.notes}</p>
        </div>
      )}

      {trade.retro_lesson && (
        <div className="bg-surface border border-border rounded-xl p-5">
          <h2 className="text-sm uppercase tracking-wide text-muted mb-2">לקח בדיעבד</h2>
          <p className="text-sm whitespace-pre-wrap">{trade.retro_lesson}</p>
        </div>
      )}
    </div>
  );
}
