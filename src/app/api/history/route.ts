import { NextResponse } from "next/server";
import { fetchDailyHistory } from "@/lib/market/yahoo";
import { createClient } from "@/lib/supabase/server";

// GET /api/history?symbol=AAPL&from=2026-01-01&to=2026-03-01
//   → { bars: [{ time: 'YYYY-MM-DD', open, high, low, close }, …] }
//
// Daily OHLC for the trade chart. Finnhub's free tier has NO historical
// candles (the /stock/candle endpoint is premium and 403s on free keys), so
// this deliberately uses Yahoo's keyless chart endpoint — server-side, like
// every other market call (CORS + consistency; INVARIANT: keys/fetches never
// live in the browser). If the source fails we return an error status and the
// UI shows "אין נתונים" — bars are never fabricated.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

  try {
    const bars = await fetchDailyHistory(symbol, from, to);
    if (bars.length === 0) {
      return NextResponse.json({ error: "no data" }, { status: 404 });
    }
    // A window that ended in the past is immutable (a closed trade's chart
    // never changes) → cache hard at the CDN. A window reaching today keeps a
    // short TTL so an open trade's chart stays fresh.
    const today = new Date().toISOString().slice(0, 10);
    const cacheControl =
      to < today
        ? "private, max-age=86400, stale-while-revalidate=604800"
        : "private, max-age=300";
    return NextResponse.json({ bars }, { headers: { "Cache-Control": cacheControl } });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "history failed" },
      { status: 502 }
    );
  }
}
