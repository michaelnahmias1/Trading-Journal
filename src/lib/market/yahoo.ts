import type { FxProvider, FxResult, PriceProvider } from "./types";

// Yahoo Finance — free, NO API key required, near-real-time quotes. The public
// chart endpoint (v8) returns the current market price in `meta.regularMarketPrice`
// and works for equities AND FX pairs (e.g. "USDILS=X").
//
// Hard rule: we NEVER fabricate a value. If Yahoo can't be reached, or returns no
// price, we throw / omit the symbol so the UI shows "missing" — never an invented
// number (this is what replaced the old mock that reported e.g. AMZN = $300).

const CHART_BASE = "https://query1.finance.yahoo.com/v8/finance/chart";

// A browser-like User-Agent — Yahoo's public endpoint rejects some bare requests.
const HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json",
};

async function fetchYahooPrice(yahooSymbol: string): Promise<number> {
  const url = `${CHART_BASE}/${encodeURIComponent(yahooSymbol)}?interval=1m&range=1d`;
  const res = await fetch(url, {
    headers: HEADERS,
    next: { revalidate: 30 }, // refresh server-side well within the 60s budget
  });
  if (!res.ok) throw new Error(`Yahoo quote failed for ${yahooSymbol}: ${res.status}`);
  const data = (await res.json()) as {
    chart?: { result?: { meta?: { regularMarketPrice?: number } }[] };
  };
  const price = data.chart?.result?.[0]?.meta?.regularMarketPrice;
  if (typeof price !== "number" || !Number.isFinite(price)) {
    throw new Error(`Yahoo: no price for ${yahooSymbol}`);
  }
  return price;
}

// Stooq — free, no key, real (delayed) quotes via CSV. Used as a fallback because
// Yahoo sometimes rate-limits requests coming from cloud/serverless IPs. US
// tickers take a ".us" suffix. Still real data, never invented.
async function fetchStooqPrice(symbol: string): Promise<number> {
  const stooqSym = symbol.includes(".") ? symbol : `${symbol}.us`;
  const url = `https://stooq.com/q/l/?s=${encodeURIComponent(
    stooqSym.toLowerCase()
  )}&f=sd2t2ohlcv&h&e=csv`;
  const res = await fetch(url, { next: { revalidate: 30 } });
  if (!res.ok) throw new Error(`Stooq quote failed for ${symbol}: ${res.status}`);
  const csv = await res.text();
  // header line + one data line: Symbol,Date,Time,Open,High,Low,Close,Volume
  const cols = csv.trim().split("\n")[1]?.split(",") ?? [];
  const close = Number(cols[6]);
  if (!Number.isFinite(close) || close <= 0) {
    throw new Error(`Stooq: no price for ${symbol}`);
  }
  return close;
}

async function fetchEquityPrice(symbol: string): Promise<number> {
  try {
    return await fetchYahooPrice(symbol);
  } catch {
    // Fall back to a second real source before giving up. If BOTH fail the
    // symbol is reported as missing — we never substitute a fabricated price.
    return fetchStooqPrice(symbol);
  }
}

export class YahooPriceProvider implements PriceProvider {
  async getQuote(symbol: string): Promise<number> {
    return fetchEquityPrice(symbol.toUpperCase());
  }

  async getQuotes(symbols: string[]): Promise<Record<string, number>> {
    // Per-symbol resilience: one bad ticker must not blank out the rest. Failed
    // symbols are simply OMITTED so the caller reports them as "missing" rather
    // than substituting a made-up price.
    const results = await Promise.allSettled(
      symbols.map(async (s) => {
        const sym = s.toUpperCase();
        return [sym, await fetchEquityPrice(sym)] as const;
      })
    );
    const out: Record<string, number> = {};
    for (const r of results) {
      if (r.status === "fulfilled") out[r.value[0]] = r.value[1];
    }
    return out;
  }
}

// ── Daily OHLC history (for the per-trade chart) ─────────────────────────────

export interface DailyBar {
  time: string; // 'YYYY-MM-DD'
  open: number;
  high: number;
  low: number;
  close: number;
}

async function fetchYahooDailyHistory(
  symbol: string,
  from: string,
  to: string
): Promise<DailyBar[]> {
  const period1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000);
  // +1 day so the `to` session itself is included (period2 is exclusive-ish).
  const period2 = Math.floor(Date.parse(`${to}T00:00:00Z`) / 1000) + 86_400;
  const url =
    `${CHART_BASE}/${encodeURIComponent(symbol.toUpperCase())}` +
    `?interval=1d&period1=${period1}&period2=${period2}`;
  const res = await fetch(url, { headers: HEADERS, next: { revalidate: 300 } });
  if (!res.ok) throw new Error(`Yahoo history failed for ${symbol}: ${res.status}`);
  const data = (await res.json()) as {
    chart?: {
      result?: {
        timestamp?: number[];
        indicators?: {
          quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[] }[];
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
      continue; // partial bar — skip it rather than fabricate values
    }
    // The timestamp is the session's opening time in the exchange's timezone;
    // the UTC calendar date of that moment is the trading date for US/EU hours.
    bars.push({ time: new Date(ts[i] * 1000).toISOString().slice(0, 10), open, high, low, close });
  }
  return bars;
}

// Stooq daily-history CSV — the same second real source the quotes fall back
// to when Yahoo rate-limits serverless IPs. Header: Date,Open,High,Low,Close,…
async function fetchStooqDailyHistory(
  symbol: string,
  from: string,
  to: string
): Promise<DailyBar[]> {
  const stooqSym = (symbol.includes(".") ? symbol : `${symbol}.us`).toLowerCase();
  const d1 = from.replaceAll("-", "");
  const d2 = to.replaceAll("-", "");
  const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSym)}&d1=${d1}&d2=${d2}&i=d`;
  const res = await fetch(url, { next: { revalidate: 300 } });
  if (!res.ok) throw new Error(`Stooq history failed for ${symbol}: ${res.status}`);
  const lines = (await res.text()).trim().split("\n");
  const bars: DailyBar[] = [];
  for (const line of lines.slice(1)) {
    const [date, open, high, low, close] = line.split(",");
    const o = Number(open), h = Number(high), l = Number(low), c = Number(close);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) continue;
    if (![o, h, l, c].every((n) => Number.isFinite(n) && n > 0)) continue;
    bars.push({ time: date, open: o, high: h, low: l, close: c });
  }
  if (bars.length === 0) throw new Error(`Stooq history: no data for ${symbol}`);
  return bars;
}

/**
 * Daily bars for [from, to] (inclusive, 'YYYY-MM-DD'). Yahoo first (keyless,
 * like the quotes), Stooq as the second REAL source. Bars with missing OHLC
 * are dropped, never invented; throws when both sources fail so the UI can
 * say "אין נתונים".
 */
export async function fetchDailyHistory(
  symbol: string,
  from: string,
  to: string
): Promise<DailyBar[]> {
  try {
    return await fetchYahooDailyHistory(symbol, from, to);
  } catch {
    return fetchStooqDailyHistory(symbol, from, to);
  }
}

export class YahooFxProvider implements FxProvider {
  async getUsdIlsRate(): Promise<FxResult> {
    // "USDILS=X" = how many ILS per 1 USD, intraday & live.
    try {
      const url = `${CHART_BASE}/${encodeURIComponent("USDILS=X")}?interval=1m&range=1d`;
      const res = await fetch(url, { headers: HEADERS, next: { revalidate: 30 } });
      if (!res.ok) throw new Error(`Yahoo FX failed: ${res.status}`);
      const data = (await res.json()) as {
        chart?: {
          result?: { meta?: { regularMarketPrice?: number; regularMarketTime?: number } }[];
        };
      };
      const meta = data.chart?.result?.[0]?.meta;
      const rate = meta?.regularMarketPrice;
      if (typeof rate !== "number" || !Number.isFinite(rate)) {
        throw new Error("Yahoo FX: no rate");
      }
      // `regularMarketTime` is epoch SECONDS of the last quote.
      const asOf =
        typeof meta?.regularMarketTime === "number"
          ? meta.regularMarketTime * 1000
          : Date.now();
      return { rate, asOf };
    } catch {
      // Fallback to Frankfurter (ECB reference rates — real, free, no key). Daily
      // cadence, but a genuine published rate, never an invented one.
      const res = await fetch("https://api.frankfurter.app/latest?from=USD&to=ILS", {
        next: { revalidate: 60 },
      });
      if (!res.ok) throw new Error(`FX fallback failed: ${res.status}`);
      const data = (await res.json()) as { rates?: { ILS?: number }; date?: string };
      const rate = data.rates?.ILS;
      if (typeof rate !== "number" || !Number.isFinite(rate)) {
        throw new Error("FX fallback: malformed response");
      }
      const parsed = data.date ? Date.parse(data.date) : NaN;
      return { rate, asOf: Number.isNaN(parsed) ? Date.now() : parsed };
    }
  }
}
