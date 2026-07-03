import { NextResponse } from "next/server";
import { fetchDailyHistory, type DailyBar } from "@/lib/market/history";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";

// GET /api/history?symbol=AAPL&from=2026-01-01&to=2026-03-01
//   → { bars: [{ time: 'YYYY-MM-DD', open, high, low, close }, …] }
//
// CACHE-FIRST daily OHLC for the trade chart. A closed trade's window is
// immutable, so after ONE successful fetch it lives in app_cache forever and
// never touches the network again — this is what makes source rate limits a
// non-issue for a single-user journal. Windows that reach "today" (open
// trades) get a short TTL instead.
//
// Sources (see lib/market/history.ts): Stooq primary, Yahoo cookie+crumb
// secondary. Keys/fetches stay server-side; symbols normalized UPPERCASE.
// "אין נתונים" is returned only after cache AND both sources fail — bars are
// never fabricated.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const OPEN_WINDOW_TTL_MS = 15 * 60 * 1000; // open-trade windows refresh cheaply

type HistoryPayload = { bars: DailyBar[]; fetchedAt: number };

function respond(bars: DailyBar[], immutable: boolean) {
  return NextResponse.json(
    { bars },
    {
      headers: {
        // The browser cache makes re-opening a trade instant; immutable
        // (fully-past) windows can be held for a week.
        "Cache-Control": immutable
          ? "private, max-age=604800, immutable"
          : "private, max-age=300",
      },
    }
  );
}

async function readCache(
  supabase: SupabaseClient,
  key: string
): Promise<HistoryPayload | null> {
  const { data } = await supabase
    .from("app_cache")
    .select("payload")
    .eq("key", key)
    .maybeSingle();
  const p = data?.payload as HistoryPayload | undefined;
  return p && Array.isArray(p.bars) && p.bars.length > 0 ? p : null;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") ?? "").trim().toUpperCase();
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  if (!symbol || !DATE_RE.test(from) || !DATE_RE.test(to) || from > to) {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }

  const today = new Date().toISOString().slice(0, 10);
  const immutable = to < today; // the window ended in the past → it can't change
  const cacheKey = `hist_${symbol}|${from}|${to}`;

  // 1. Cache first — before ANY network call.
  let cached: HistoryPayload | null = null;
  try {
    cached = await readCache(supabase, cacheKey);
  } catch {
    // cache being down must not take the chart down — fall through to fetch
  }
  if (cached && (immutable || Date.now() - cached.fetchedAt < OPEN_WINDOW_TTL_MS)) {
    return respond(cached.bars, immutable);
  }

  // 2. Fetch from the sources (Stooq → Yahoo).
  try {
    const bars = await fetchDailyHistory(symbol, from, to);
    if (bars.length === 0) throw new Error("no data");
    const payload: HistoryPayload = { bars, fetchedAt: Date.now() };
    // Store best-effort; a cache write failure must not fail the response.
    await supabase
      .from("app_cache")
      .upsert({ key: cacheKey, payload, updated_at: new Date().toISOString() })
      .then(
        () => {},
        () => {}
      );
    return respond(bars, immutable);
  } catch (e) {
    // 3. Both sources failed. A stale cached window (open trade) is still REAL
    //    data — serve it over an error.
    if (cached) return respond(cached.bars, false);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "history failed" },
      { status: 502 }
    );
  }
}
