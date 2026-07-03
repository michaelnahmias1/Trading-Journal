// Daily OHLC history for the per-trade chart. SERVER-SIDE ONLY.
//
// Source order is deliberate:
//   1. Stooq (keyless, serves datacenter IPs) — PRIMARY.
//   2. Yahoo v8 chart — SECONDARY, and only with a proper cookie+crumb
//      handshake; the bare endpoint 401/429-blocks datacenter IPs (Vercel),
//      which is exactly how the chart came to show "אין נתונים" on every
//      trade in production.
// The route on top of this adds a DB cache (app_cache) so a closed trade's
// immutable window is fetched from the network at most once, ever.
//
// Hard rule everywhere: bars are REAL or absent — never fabricated.

export interface DailyBar {
  time: string; // 'YYYY-MM-DD'
  open: number;
  high: number;
  low: number;
  close: number;
}

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "*/*",
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ── Stooq (primary) ──────────────────────────────────────────────────────────
// CSV endpoint: Date,Open,High,Low,Close,Volume. US tickers take a ".us"
// suffix and Stooq wants lowercase — the ONLY place lowercase is allowed
// (symbols stay UPPERCASE everywhere else, per invariant).
async function fetchStooqDailyHistory(
  symbol: string,
  from: string,
  to: string
): Promise<DailyBar[]> {
  const stooqSym = (symbol.includes(".") ? symbol : `${symbol}.us`).toLowerCase();
  const d1 = from.replaceAll("-", "");
  const d2 = to.replaceAll("-", "");
  const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSym)}&d1=${d1}&d2=${d2}&i=d`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Stooq history failed for ${symbol}: ${res.status}`);
  const body = (await res.text()).trim();

  // Stooq soft-fails with HTTP 200 and a text body — treat those as failures
  // that fall through to the next source, never as data.
  const lower = body.toLowerCase();
  if (lower.includes("exceeded the daily hits limit")) {
    throw new Error("Stooq: daily hits limit exceeded");
  }
  if (lower.startsWith("no data") || lower.includes("brak danych")) {
    throw new Error(`Stooq: no data for ${symbol}`);
  }
  const lines = body.split("\n");
  if (!lines[0]?.toLowerCase().startsWith("date,")) {
    throw new Error(`Stooq: unexpected response for ${symbol}`);
  }

  const bars: DailyBar[] = [];
  for (const line of lines.slice(1)) {
    const [date, open, high, low, close] = line.split(",");
    const o = Number(open), h = Number(high), l = Number(low), c = Number(close);
    if (!DATE_RE.test(date ?? "")) continue;
    if (![o, h, l, c].every((n) => Number.isFinite(n) && n > 0)) continue;
    bars.push({ time: date, open: o, high: h, low: l, close: c });
  }
  if (bars.length === 0) throw new Error(`Stooq: no data for ${symbol}`);
  return bars;
}

// ── Yahoo (secondary) — cookie + crumb handshake ─────────────────────────────
// The public chart endpoint rejects bare datacenter requests. A session cookie
// (from fc.yahoo.com) plus the matching crumb makes it usable — still expect
// it to be flaky from serverless IPs; it is the fallback, not the primary.

let yahooAuth: { cookie: string; crumb: string; fetchedAt: number } | null = null;
const YAHOO_AUTH_TTL_MS = 30 * 60 * 1000;

async function getYahooAuth(): Promise<{ cookie: string; crumb: string }> {
  if (yahooAuth && Date.now() - yahooAuth.fetchedAt < YAHOO_AUTH_TTL_MS) return yahooAuth;

  // Any request to fc.yahoo.com sets the session cookie (the 404 body is fine).
  const r1 = await fetch("https://fc.yahoo.com/", {
    headers: BROWSER_HEADERS,
    cache: "no-store",
    redirect: "manual",
  });
  const cookie = r1.headers.get("set-cookie")?.split(";")[0] ?? "";
  if (!cookie) throw new Error("Yahoo auth: no session cookie");

  const r2 = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
    headers: { ...BROWSER_HEADERS, Cookie: cookie },
    cache: "no-store",
  });
  const crumb = (await r2.text()).trim();
  if (!r2.ok || !crumb || crumb.includes("{") || crumb.length > 32) {
    throw new Error(`Yahoo auth: no crumb (${r2.status})`);
  }
  yahooAuth = { cookie, crumb, fetchedAt: Date.now() };
  return yahooAuth;
}

async function fetchYahooDailyHistory(
  symbol: string,
  from: string,
  to: string
): Promise<DailyBar[]> {
  const { cookie, crumb } = await getYahooAuth();
  const period1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
  // +1 day so the `to` session itself is included.
  const period2 = Math.floor(Date.parse(`${to}T00:00:00Z`) / 1000) + 86_400;
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol.toUpperCase())}` +
    `?interval=1d&period1=${period1}&period2=${period2}&crumb=${encodeURIComponent(crumb)}`;
  const res = await fetch(url, {
    headers: { ...BROWSER_HEADERS, Cookie: cookie },
    cache: "no-store",
  });
  if (res.status === 401 || res.status === 403 || res.status === 429) {
    yahooAuth = null; // session went bad — next attempt re-handshakes
  }
  if (!res.ok) throw new Error(`Yahoo history failed for ${symbol}: ${res.status}`);
  const data = (await res.json()) as {
    chart?: {
      result?: {
        timestamp?: number[];
        indicators?: {
          quote?: {
            open?: (number | null)[];
            high?: (number | null)[];
            low?: (number | null)[];
            close?: (number | null)[];
          }[];
        };
      }[];
    };
  };
  const result = data.chart?.result?.[0];
  const ts = result?.timestamp ?? [];
  const q = result?.indicators?.quote?.[0];
  if (!q || ts.length === 0) throw new Error(`Yahoo history: no data for ${symbol}`);

  const bars: DailyBar[] = [];
  for (let i = 0; i < ts.length; i++) {
    const open = q.open?.[i];
    const high = q.high?.[i];
    const low = q.low?.[i];
    const close = q.close?.[i];
    if (
      typeof open !== "number" ||
      typeof high !== "number" ||
      typeof low !== "number" ||
      typeof close !== "number"
    ) {
      continue; // partial bar — skip, never fabricate
    }
    bars.push({ time: new Date(ts[i] * 1000).toISOString().slice(0, 10), open, high, low, close });
  }
  if (bars.length === 0) throw new Error(`Yahoo history: no data for ${symbol}`);
  return bars;
}

/**
 * Daily bars for [from, to] (inclusive). Stooq first, Yahoo (cookie+crumb)
 * second. Throws when BOTH fail so the caller can show "אין נתונים".
 */
export async function fetchDailyHistory(
  symbol: string,
  from: string,
  to: string
): Promise<DailyBar[]> {
  try {
    return await fetchStooqDailyHistory(symbol, from, to);
  } catch {
    return fetchYahooDailyHistory(symbol, from, to);
  }
}
