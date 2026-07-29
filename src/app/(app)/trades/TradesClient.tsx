"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  grossPnl,
  isClosed,
  netFromGross,
  netPnl,
  positionSize,
  remainingQuantity,
  remainingRoundTripCommission,
} from "@/lib/calculations";
import { formatMoney, formatNumber, formatPercent, pnlColor } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import { useLiveQuotes } from "@/lib/useLiveQuotes";
import type { Currency, Strategy, Tag, Trade, TradeClose, TradeTag } from "@/lib/types";
import { AddTradeForm } from "./AddTradeForm";
import { EditTradeModal } from "./EditTradeModal";
import { TagEditorModal } from "./TagEditorModal";

type Filter = "open" | "closed";

export function TradesClient({
  trades: initialTrades,
  strategies,
  defaultCommission,
  closes,
  tags = [],
  tradeTags = [],
}: {
  trades: Trade[];
  strategies: Strategy[];
  defaultCommission: number;
  closes: TradeClose[];
  tags?: Tag[];
  tradeTags?: TradeTag[];
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("open");

  // The list is seeded from the server (where auth + RLS are reliable) and then
  // updated OPTIMISTICALLY on each mutation, so trades land in the right bucket
  // instantly instead of waiting on a full server round-trip — which is what
  // caused the lag and the "rows flicker / vanish until refresh" feeling.
  //
  // We deliberately do NOT re-query from the browser on mount: that could return
  // an empty set before the client session is ready and blank out the list.
  // Reconciliation goes through the server (router.refresh) instead.
  const [trades, setTrades] = useState<Trade[]>(initialTrades);

  // Adopt the authoritative list whenever the server sends a fresh one
  // (navigation or router.refresh after a mutation).
  useEffect(() => {
    setTrades(initialTrades);
  }, [initialTrades]);

  // Long-press (mobile) / right-click (desktop) / kebab button opens an action
  // menu per trade.
  const [menuTrade, setMenuTrade] = useState<Trade | null>(null);
  const [editTrade, setEditTrade] = useState<Trade | null>(null);
  const [tagTrade, setTagTrade] = useState<Trade | null>(null);

  const open = useMemo(() => trades.filter((t) => !isClosed(t)), [trades]);
  const closed = useMemo(() => trades.filter(isClosed), [trades]);

  // ── Tags — attachable from the row menu (open AND closed trades). ───────────
  // Seeded from the server, updated optimistically when the tag editor saves,
  // then reconciled via router.refresh (same pattern as the trades list).
  const [links, setLinks] = useState<TradeTag[]>(tradeTags);
  useEffect(() => {
    setLinks(tradeTags);
  }, [tradeTags]);

  // Tags created inside the editor aren't in the server-sent `tags` prop until
  // the refresh lands — carry them locally so the optimistic update can render.
  const [extraTags, setExtraTags] = useState<Tag[]>([]);
  const tagsById = useMemo(
    () => new Map([...tags, ...extraTags].map((t) => [t.id, t] as const)),
    [tags, extraTags]
  );
  const tagsByTrade = useMemo(() => {
    const map: Record<string, Tag[]> = {};
    for (const tt of links) {
      const tag = tagsById.get(tt.tag_id);
      if (tag) (map[tt.trade_id] ??= []).push(tag);
    }
    for (const list of Object.values(map)) list.sort((a, b) => a.name.localeCompare(b.name));
    return map;
  }, [links, tagsById]);

  // Anchored tag popover for a closed row (small button, viewing only).
  const [tagPopover, setTagPopover] = useState<{ tradeId: string; x: number; y: number } | null>(
    null
  );

  const allRows = filter === "open" ? open : closed;

  // Render in pages of 100 so a multi-year journal stays smooth.
  const PAGE = 100;
  const [visibleCount, setVisibleCount] = useState(PAGE);
  useEffect(() => setVisibleCount(PAGE), [filter]);
  const rows = allRows.length > visibleCount ? allRows.slice(0, visibleCount) : allRows;

  // Partial-close tranches grouped by trade — a partially-closed trade stays in
  // the OPEN list; only its remaining quantity shrinks.
  const closesByTrade = useMemo(() => {
    const map: Record<string, TradeClose[]> = {};
    for (const c of closes) (map[c.trade_id] ??= []).push(c);
    return map;
  }, [closes]);
  const remainingOf = (t: Trade) => remainingQuantity(t, closesByTrade[t.id] ?? []);

  // Live quotes for the open positions — the P&L column updates in real time.
  const openSymbols = useMemo(() => open.map((t) => t.symbol), [open]);
  const { quotes } = useLiveQuotes(openSymbols);

  // ── Long-press gesture — Pointer Events, one code path for touch & mouse. ───
  // THE root fix for both recurring failure modes is structural: the menu is
  // opened only when NO finger can be resting on it —
  //   • long-press: the dwell (500ms still) only ARMS it (with a haptic tick);
  //     the menu opens on pointerup/pointercancel, a beat AFTER the browser
  //     dispatched the gesture's tail click (which the row swallows). The press
  //     that opened the menu therefore cannot select, click, or "press" any
  //     menu item — there is no menu under the finger, ever.
  //   • Android fires contextmenu mid-hold: it's preventDefault-ed and the
  //     pointercancel that follows opens the menu; real mouse right-clicks
  //     (no touch press in flight) open it directly.
  // Because no ghost interaction can reach the menu, its items are plain
  // buttons — one tap acts immediately, no guard windows, no double taps.
  // Text selection is killed globally in globals.css (user-select: none on the
  // app chrome; inputs stay selectable).
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const pressOrigin = useRef<{ id: number; x: number; y: number; type: string } | null>(null);
  const MOVE_TOLERANCE_PX = 10;
  const LONG_PRESS_MS = 500;
  const MENU_OPEN_DELAY_MS = 30; // lets the tail click land (and be swallowed) first

  function openMenu(t: Trade) {
    // Clear any selection the OS started despite user-select:none.
    if (typeof window !== "undefined") window.getSelection()?.removeAllRanges();
    setMenuTrade(t);
  }

  function onRowPointerDown(e: React.PointerEvent<HTMLTableRowElement>) {
    // Right/middle mouse buttons are the contextmenu path, not a press.
    if (e.pointerType === "mouse" && e.button !== 0) return;
    longPressed.current = false;
    pressOrigin.current = { id: e.pointerId, x: e.clientX, y: e.clientY, type: e.pointerType };
    // Keep the gesture's moves/up delivered to the row even if the pointer
    // drifts slightly off it.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // capture is best-effort (may throw for exotic pointer types)
    }
    pressTimer.current = setTimeout(() => {
      // Arm only — the menu opens when the press ENDS (see onRowPointerEnd).
      longPressed.current = true;
      if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(15);
    }, LONG_PRESS_MS);
  }

  function onRowPointerMove(e: React.PointerEvent<HTMLTableRowElement>) {
    const p = pressOrigin.current;
    if (!p || e.pointerId !== p.id) return;
    // Scrolling / dragging must never trigger the menu — even after the dwell.
    if (
      Math.abs(e.clientX - p.x) > MOVE_TOLERANCE_PX ||
      Math.abs(e.clientY - p.y) > MOVE_TOLERANCE_PX
    ) {
      cancelPress();
      longPressed.current = false;
    }
  }

  function cancelPress() {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    pressOrigin.current = null;
  }

  /** pointerup AND pointercancel: where an armed long-press actually opens. */
  function onRowPointerEnd(e: React.PointerEvent<HTMLTableRowElement>, t: Trade) {
    const p = pressOrigin.current;
    cancelPress();
    if (!p || e.pointerId !== p.id) return;
    if (longPressed.current) {
      // After pointerup the browser dispatches the press's click synchronously;
      // opening on a micro-delay guarantees the menu mounts strictly after that
      // click was dispatched (and swallowed by the row's onClickCapture).
      setTimeout(() => openMenu(t), MENU_OPEN_DELAY_MS);
    }
  }

  function openTrade(t: Trade) {
    // A normal tap on the row opens the trade; a long-press is handled separately
    // and must not also navigate.
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    router.push(`/trades/${t.id}`);
  }

  // The tag editor saved: reflect the new tag set immediately (optimistic),
  // then reconcile with the server.
  function onTagsSaved(tradeId: string, attached: Tag[]) {
    setExtraTags((prev) => {
      const known = new Set([...tags, ...prev].map((t) => t.id));
      const news = attached.filter((t) => !known.has(t.id));
      return news.length > 0 ? [...prev, ...news] : prev;
    });
    setLinks((prev) => [
      ...prev.filter((l) => l.trade_id !== tradeId),
      ...attached.map((t) => ({
        trade_id: tradeId,
        tag_id: t.id,
        user_id: t.user_id,
        created_at: new Date().toISOString(),
      })),
    ]);
    router.refresh();
  }

  async function onDelete(t: Trade) {
    if (!confirm(`למחוק את העסקה ${t.symbol}? פעולה זו אינה הפיכה.`)) return;
    setMenuTrade(null);
    // Optimistic remove, then reconcile with the DB (restore on failure).
    const prev = trades;
    setTrades((ts) => ts.filter((x) => x.id !== t.id));
    const supabase = createClient();
    const { error } = await supabase.from("trades").delete().eq("id", t.id);
    if (error) {
      setTrades(prev);
      alert(`מחיקה נכשלה: ${error.message}`);
      return;
    }
    router.refresh();
  }

  // A trade was added: drop it into the list and jump to its bucket right away,
  // then reconcile with the server in the background.
  function onAdded(t?: Trade) {
    if (t) {
      setTrades((ts) => [t, ...ts.filter((x) => x.id !== t.id)]);
      setFilter(isClosed(t) ? "closed" : "open");
    } else {
      setFilter("open");
    }
    router.refresh();
  }

  // A trade was edited via the modal: swap it in place, then reconcile.
  function onSaved(t: Trade) {
    setTrades((ts) => ts.map((x) => (x.id === t.id ? t : x)));
    router.refresh();
  }

  // Unrealized gross for an open position from the live quote (null if no price).
  // Computed on the REMAINING quantity so partial closes shrink the exposure.
  const liveGross = (t: Trade): number | null => {
    const price = quotes[t.symbol.toUpperCase()];
    if (price == null) return null;
    const raw = (price - t.entry_price) * remainingOf(t);
    return t.direction === "long" ? raw : -raw;
  };

  const liveNet = (t: Trade): number | null => {
    const gross = liveGross(t);
    if (gross == null) return null;
    // Only the friction still ahead of the remaining quantity — the tranches
    // already netted their own commissions (avoids double-counting the entry).
    return netFromGross(gross, remainingRoundTripCommission(t, closesByTrade[t.id] ?? []));
  };

  const strategyName = (id: string | null) =>
    id ? strategies.find((s) => s.id === id)?.name ?? "—" : "—";

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">עסקאות</h1>
        <AddTradeForm
          strategies={strategies}
          tags={tags}
          defaultCommission={defaultCommission}
          onAdded={onAdded}
        />
      </div>

      <div className="inline-flex bg-surface border border-border rounded-lg p-1 text-sm">
        <button
          onClick={() => setFilter("open")}
          className={`px-3 py-1 rounded-md ${filter === "open" ? "bg-surface-2" : "text-muted"}`}
        >
          פתוחות ({open.length})
        </button>
        <button
          onClick={() => setFilter("closed")}
          className={`px-3 py-1 rounded-md ${filter === "closed" ? "bg-surface-2" : "text-muted"}`}
        >
          סגורות ({closed.length})
        </button>
      </div>

      <p className="text-muted text-xs">
        טיפ: הקשה על עסקה פותחת את הפרטים. ⋯ (או לחיצה ארוכה / קליק ימני) פותח עריכה, תגיות
        ומחיקה.
      </p>

      <div className="bg-surface border border-border rounded-xl overflow-x-auto select-none [-webkit-user-select:none] [-webkit-touch-callout:none] [touch-action:manipulation]">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-muted text-xs uppercase tracking-wide border-b border-border">
              <th className="text-start font-medium px-4 py-3">Ticker</th>
              {/* Direction — the header is the legend itself (green up / red down),
                  which keeps the column as narrow as the L/S badge below it. */}
              <th className="text-center font-medium px-2 py-3 w-px whitespace-nowrap">
                <span className="inline-flex items-center gap-0.5 text-[11px] leading-none">
                  <span className="text-pos" aria-hidden="true">
                    ▲
                  </span>
                  <span className="text-neg" aria-hidden="true">
                    ▼
                  </span>
                  <span className="sr-only">Direction</span>
                </span>
              </th>
              <th className="text-end font-medium px-4 py-3">Entry</th>
              <th className="text-end font-medium px-4 py-3">Qty</th>
              <th className="text-end font-medium px-4 py-3">Position Size</th>
              <th className="text-end font-medium px-4 py-3">Date</th>
              <th className="text-end font-medium px-4 py-3">
                {filter === "closed" ? "Return" : "Return (live)"}
              </th>
              <th className="text-end font-medium px-4 py-3">
                {filter === "closed" ? "Gross" : "Gross (live)"}
              </th>
              <th className="text-end font-medium px-4 py-3">
                {filter === "closed" ? "Net" : "Net (live)"}
              </th>
              <th className="text-start font-medium px-4 py-3">Setup</th>
              <th className="px-2 py-3" aria-label="פעולות" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center text-muted">
                  אין עסקאות {filter === "open" ? "פתוחות" : "סגורות"} עדיין.
                </td>
              </tr>
            )}
            {rows.map((t) => {
              const ccy = t.native_currency as Currency;
              // Closed trades show realized P&L; open trades show live unrealized.
              const gross = filter === "closed" ? grossPnl(t) : liveGross(t);
              const net = filter === "closed" ? netPnl(t) : liveNet(t);
              // Remaining (open) vs original quantity — a partial close shrinks the
              // open quantity but keeps the trade in the open list.
              const remaining = remainingOf(t);
              const isPartial = filter === "open" && remaining < t.quantity;
              // Percent is over the cost basis actually at work (remaining when open).
              const sizeBasis = filter === "closed" ? positionSize(t) : t.entry_price * remaining;
              const pct = gross == null || sizeBasis === 0 ? null : gross / sizeBasis;
              return (
                <tr
                  key={t.id}
                  onContextMenu={(e) => {
                    // Always suppress the native menu. A TOUCH long-press also
                    // fires contextmenu (Android) — that path is handled by the
                    // pointer timer, so only real mouse right-clicks open here.
                    e.preventDefault();
                    if (!pressOrigin.current || pressOrigin.current.type === "mouse") {
                      openMenu(t);
                    }
                  }}
                  onPointerDown={onRowPointerDown}
                  onPointerMove={onRowPointerMove}
                  onPointerUp={(e) => onRowPointerEnd(e, t)}
                  onPointerCancel={(e) => onRowPointerEnd(e, t)}
                  onClick={() => openTrade(t)}
                  onClickCapture={(e) => {
                    // Swallow the click that would otherwise fire after a long press.
                    if (longPressed.current) {
                      e.preventDefault();
                      e.stopPropagation();
                    }
                  }}
                  className="border-b border-border/60 hover:bg-surface-2/50 select-none cursor-pointer [-webkit-touch-callout:none]"
                >
                  <td className="px-4 py-3">
                    <span className="font-medium">{t.symbol}</span>
                    <span className="text-muted text-xs ms-1">{ccy}</span>
                  </td>
                  <td className="px-2 py-3 text-center w-px whitespace-nowrap">
                    <span
                      title={t.direction === "long" ? "Long" : "Short"}
                      className={`inline-flex items-center justify-center w-5 h-5 rounded text-[11px] font-bold leading-none text-background ${
                        t.direction === "long" ? "bg-pos" : "bg-neg"
                      }`}
                    >
                      {t.direction === "long" ? "L" : "S"}
                      <span className="sr-only">{t.direction === "long" ? "Long" : "Short"}</span>
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end tnum">{formatMoney(t.entry_price, ccy)}</td>
                  <td className="px-4 py-3 text-end tnum">
                    {filter === "closed" ? (
                      formatNumber(t.quantity, 0)
                    ) : (
                      <>
                        {formatNumber(remaining, 0)}
                        {isPartial && (
                          <span className="text-muted text-xs ms-1">
                            ({formatNumber(t.quantity, 0)})
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-3 text-end tnum">
                    {formatMoney(filter === "closed" ? positionSize(t) : t.entry_price * remaining, ccy)}
                  </td>
                  <td className="px-4 py-3 text-end tnum text-muted">{t.entry_date}</td>
                  <td className={`px-4 py-3 text-end tnum ${pnlColor(pct ?? 0)}`}>
                    {pct == null
                      ? "—"
                      : `${pct > 0 ? "+" : ""}${formatPercent(pct)}`}
                  </td>
                  <td className={`px-4 py-3 text-end tnum ${pnlColor(gross ?? 0)}`}>
                    {gross == null ? "—" : formatMoney(gross, ccy, { signed: true })}
                  </td>
                  <td className={`px-4 py-3 text-end tnum ${pnlColor(net ?? 0)}`}>
                    {net == null ? "—" : formatMoney(net, ccy, { signed: true })}
                  </td>
                  <td className="px-4 py-3 text-muted">{strategyName(t.strategy_id)}</td>
                  <td className="px-2 py-3 text-end whitespace-nowrap">
                    {/* View-only tag balloon — closed rows, when tags exist. */}
                    {filter === "closed" && (tagsByTrade[t.id]?.length ?? 0) > 0 && (
                      <button
                        type="button"
                        aria-label="הצגת תגיות"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          // The row itself navigates; the tag balloon must not.
                          e.stopPropagation();
                          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                          setTagPopover((p) =>
                            p?.tradeId === t.id
                              ? null
                              : { tradeId: t.id, x: r.left + r.width / 2, y: r.bottom + 6 }
                          );
                        }}
                        className="text-muted hover:text-text text-xs px-1.5 py-0.5 rounded-md border border-border bg-surface-2/60 me-1.5"
                      >
                        🏷 {tagsByTrade[t.id].length}
                      </button>
                    )}
                    {/* Always-visible menu affordance — long-press stays as the
                        secondary gesture, this is the discoverable one. */}
                    <button
                      type="button"
                      aria-label="תפריט פעולות"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        openMenu(t);
                      }}
                      className="text-muted hover:text-text text-sm px-2 py-0.5 rounded-md hover:bg-surface-2"
                    >
                      ⋯
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {allRows.length > visibleCount && (
          <button
            type="button"
            onClick={() => setVisibleCount((n) => n + PAGE)}
            className="w-full py-3 text-sm text-accent hover:bg-surface-2/50 border-t border-border"
          >
            הצגת עוד ({allRows.length - visibleCount} נוספות)
          </button>
        )}
      </div>

      {/* Tag balloon for a closed row: transparent backdrop closes it, the
          bubble is anchored under the row's tag button. */}
      {tagPopover && (
        <div
          className="fixed inset-0 z-50"
          onClick={(e) => {
            e.stopPropagation();
            setTagPopover(null);
          }}
        >
          <div
            className="fixed z-50 bg-surface border border-border rounded-lg shadow-xl p-2.5 max-w-56"
            style={{
              top: Math.min(tagPopover.y, window.innerHeight - 120),
              left: Math.max(8, Math.min(tagPopover.x - 100, window.innerWidth - 232)),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap gap-1.5">
              {(tagsByTrade[tagPopover.tradeId] ?? []).map((tag) => (
                <span
                  key={tag.id}
                  className="inline-block bg-surface-2 border border-border rounded-full px-2 py-0.5 text-xs"
                >
                  {tag.name}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Long-press / right-click / ⋯ action menu. It mounts only after the
          opening press has fully ended (see onRowPointerEnd), so items are
          plain buttons — the first tap acts, nothing needs a second press. */}
      {menuTrade && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50"
          onClick={() => setMenuTrade(null)}
        >
          <div
            className="bg-surface border border-border rounded-t-2xl sm:rounded-2xl w-full sm:max-w-sm p-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 text-center text-sm text-muted">
              {menuTrade.symbol} · {menuTrade.direction === "long" ? "לונג" : "שורט"}
            </div>
            <button
              onClick={() => {
                setEditTrade(menuTrade);
                setMenuTrade(null);
              }}
              className="w-full text-start px-4 py-3 rounded-lg hover:bg-surface-2 text-sm"
            >
              ✏️ עריכת עסקה
            </button>
            <button
              onClick={() => {
                setTagTrade(menuTrade);
                setMenuTrade(null);
              }}
              className="w-full text-start px-4 py-3 rounded-lg hover:bg-surface-2 text-sm"
            >
              🏷 תגיות
            </button>
            <button
              onClick={() => onDelete(menuTrade)}
              className="w-full text-start px-4 py-3 rounded-lg hover:bg-surface-2 text-sm text-neg"
            >
              🗑️ מחיקת עסקה
            </button>
            <button
              onClick={() => setMenuTrade(null)}
              className="w-full text-center px-4 py-3 rounded-lg hover:bg-surface-2 text-sm text-muted mt-1"
            >
              ביטול
            </button>
          </div>
        </div>
      )}

      {/* Tag editor — attach/remove tags on any trade, open or closed. */}
      {tagTrade && (
        <TagEditorModal
          trade={tagTrade}
          allTags={[...tags, ...extraTags]}
          initialTagNames={(tagsByTrade[tagTrade.id] ?? []).map((t) => t.name)}
          onClose={() => setTagTrade(null)}
          onSaved={onTagsSaved}
        />
      )}

      {editTrade && (
        <EditTradeModal
          trade={editTrade}
          strategies={strategies}
          allTags={tags}
          initialTagNames={(tagsByTrade[editTrade.id] ?? []).map((t) => t.name)}
          onClose={() => setEditTrade(null)}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}
