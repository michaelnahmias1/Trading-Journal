// Max Favorable Excursion (MFE) price, derived from REAL daily bars. SERVER-SIDE
// ONLY — it fetches history and reads/writes app_cache, same as /api/history.
//
// The "max profit" a trade ever showed is no longer typed by hand: it is the
// best price the position reached while it was OPEN — the highest HIGH between
// entry and exit for a long, the lowest LOW for a short — measured against the
// entry. The gross figure and capture efficiency are DERIVED from this price in
// calculations.ts, exactly as before; only the *source* of the price changed
// from manual entry to automatic price analysis.
//
// Hard rule (inherited from history.ts): the price is REAL or null — never
// fabricated. A window with no bars, or every source failing, yields null and
// the UI simply shows nothing rather than a guessed number.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Trade } from "@/lib/types";
import { fetchDailyHistory } from "./history";

const OPEN_WINDOW_TTL_MS = 15 * 60 * 1000; // still-open windows refresh cheaply

type MfePayload = { price: number; fetchedAt: number };

async function readCache(supabase: SupabaseClient, key: string): Promise<MfePayload | null> {
  const { data } = await supabase
    .from("app_cache")
    .select("payload")
    .eq("key", key)
    .maybeSingle();
  const p = data?.payload as MfePayload | undefined;
  return p && Number.isFinite(p.price) && p.price > 0 ? p : null;
}

/**
 * Best price the position reached while open, from daily bars over
 * [entry_date, exit_date] (or [entry_date, today] while still open):
 *   • long  → the highest HIGH in the window
 *   • short → the lowest LOW in the window
 * Returns null when the window is empty or all history sources fail. Cached in
 * app_cache like the chart: a closed trade's window is immutable, so it is
 * fetched at most once and costs nothing thereafter.
 */
export async function maxFavorablePriceFromHistory(
  supabase: SupabaseClient,
  trade: Trade
): Promise<number | null> {
  const from = trade.entry_date.slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const to = (trade.exit_date ?? today).slice(0, 10);
  if (from > to) return null;

  const symbol = trade.symbol.toUpperCase();
  const immutable = to < today; // window ended in the past → it can never change
  const cacheKey = `mfe_${symbol}|${from}|${to}|${trade.direction}`;

  // 1. Cache first — an immutable window (closed trade) is served forever.
  let cached: MfePayload | null = null;
  try {
    cached = await readCache(supabase, cacheKey);
  } catch {
    // cache being down must not block the computation — fall through to fetch
  }
  if (cached && (immutable || Date.now() - cached.fetchedAt < OPEN_WINDOW_TTL_MS)) {
    return cached.price;
  }

  // 2. Fetch real bars and reduce to the direction-appropriate extreme.
  try {
    const bars = await fetchDailyHistory(symbol, from, to);
    if (bars.length === 0) throw new Error("no bars");
    const price =
      trade.direction === "long"
        ? Math.max(...bars.map((b) => b.high))
        : Math.min(...bars.map((b) => b.low));
    if (!Number.isFinite(price) || price <= 0) throw new Error("no valid extreme");

    // Store best-effort; a cache-write failure must not fail the value.
    await supabase
      .from("app_cache")
      .upsert({
        key: cacheKey,
        payload: { price, fetchedAt: Date.now() } satisfies MfePayload,
        updated_at: new Date().toISOString(),
      })
      .then(
        () => {},
        () => {}
      );
    return price;
  } catch {
    // Both/all sources failed. A stale cached price (open window) is still REAL.
    return cached?.price ?? null;
  }
}
