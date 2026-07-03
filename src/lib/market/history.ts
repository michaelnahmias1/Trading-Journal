// Daily OHLC history for the per-trade chart. SERVER-SIDE ONLY.
//
// PRODUCTION EVIDENCE (round 3): app_cache contained ZERO hist_ rows — the
// keyless sources never succeeded even once from the deployment's egress IPs.
// Stooq's per-IP daily quota is shared with every other app on the same
// serverless IP (permanently exhausted), and Yahoo blocks datacenter IPs even
// with the cookie+crumb handshake. The only deterministic fix is an OFFICIAL
// keyed API that serves datacenter traffic:
//
//   1. Twelve Data (TWELVEDATA_API_KEY, free tier ~800 req/day) — PRIMARY.
//      With the immutable app_cache on top, each closed trade costs ONE
//      request ever, so the free quota is effectively unlimited here.
//   2. Stooq (keyless) — fallback.
//   3. Yahoo v8 chart — last resort, cookie+crumb when possible, bare
//      otherwise.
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

function isValidBar(o: number, h: number, l: number, c: number): boolean {
  return [o, h, l, c].every((n) => Number.isFinite(n) && n > 0);
}

// ── Twelve Data (primary, keyed) ─────────────────────────────────────────────
// Official API, explicitly serves server/datacenter traffic. Free tier is 8
// req/min · ~800/day — plenty behind the immutable cache. Errors (including
// rate limits) come back as HTTP 200 with { status: "error" } — treat those as
// failures that fall through, never as data.
async function fetchTwelveDataDailyHistory(
  symbol: string,
  from: string,
  to: string
): Promise<DailyBar[]> {
  const key = process.env.TWELVEDATA_API_KEY;
  if (!key) throw new Error("Twelve Data: TWELVEDATA_API_KEY not configured");
  const url =
    `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol.toUpperCase())}` +
    `&interval=1day&start_date=${from}&end_date=${to}&outputsize=5000` +
    `&apikey=${encodeURIComponent(key)}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Twelve Data failed for ${symbol}: ${res.status}`);
  const data = (await res.json()) as {
    status?: string;
    message?: string;
    values?: { datetime?: string; open?: string; high?: string; low?: string; close?: string }[];
  };
  if (data.status === "error" || !Array.isArray(data.values)) {
    throw new Error(`Twelve Data: ${data.message ?? `no data for ${symbol}`}`);
  }

  const bars: DailyBar[] = [];
  for (const v of data.values) {
    const time = (v.datetime ?? "").slice(0, 10);
    const o = Number(v.open), h = Number(v.high), l = Number(v.low), c = Number(v.close);
    if (!DATE_RE.test(time) || !isValidBar(o, h, l, c)) continue;
    bars.push({ time, open: o, high: h, low: l, close: c });
  }
  if (bars.length === 0) throw new Error(`Twelve Data: no data for ${symbol}`);
  // Twelve Data returns newest-first; the chart wants ascending time.
  bars.sort((a, b) => a.time.localeCompare(b.time));
  return bars;
}

// ── Stooq (keyless fallback) ─────────────────────────────────────────────────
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
    if (!isValidBar(o, h, l, c)) continue;
    bars.push({ time: date, open: o, high: h, low: l, close: c });
  }
  if (bars.length === 0) throw new Error(`Stooq: no data for ${symbol}`);
  return bars;
}

// ── Yahoo (last resort) — cookie + crumb when possible, bare otherwise ───────
// The public chart endpoint rejects most bare datacenter requests. A session
// cookie (from fc.yahoo.com) plus the matching crumb helps sometimes; when the
// handshake itself is blocked we still try the bare endpoint — it costs one
// request and occasionally works.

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
  // Handshake is best-effort: when Yahoo blocks it we go in bare rather than
  // giving up — the bare endpoint does answer some IPs.
  let cookie = "";
  let crumb = "";
  try {
    ({ cookie, crumb } = await getYahooAuth());
  } catch {
    // bare attempt below
  }
  const period1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
  // +1 day so the `to` session itself is included.
  const period2 = Math.floor(Date.parse(`${to}T00:00:00Z`) / 1000) + 86_400;
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol.toUpperCase())}` +
    `?interval=1d&period1=${period1}&period2=${period2}` +
    (crumb ? `&crumb=${encodeURIComponent(crumb)}` : "");
  const res = await fetch(url, {
    headers: cookie ? { ...BROWSER_HEADERS, Cookie: cookie } : BROWSER_HEADERS,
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
 * Daily bars for [from, to] (inclusive). Twelve Data (when a key is
 * configured) → Stooq → Yahoo. Throws an aggregate error when ALL fail so the
 * caller can show what actually happened instead of a bare "אין נתונים".
 */
export async function fetchDailyHistory(
  symbol: string,
  from: string,
  to: string
): Promise<DailyBar[]> {
  const attempts: Array<() => Promise<DailyBar[]>> = [];
  if (process.env.TWELVEDATA_API_KEY) {
    attempts.push(() => fetchTwelveDataDailyHistory(symbol, from, to));
  }
  attempts.push(
    () => fetchStooqDailyHistory(symbol, from, to),
    () => fetchYahooDailyHistory(symbol, from, to)
  );

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (e) {
      errors.push(e instanceof Error ? e.message : "history source failed");
    }
  }
  throw new Error(errors.join(" | "));
}
