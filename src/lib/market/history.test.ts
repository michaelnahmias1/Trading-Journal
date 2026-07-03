import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDailyHistory } from "./history";

const STOOQ_CSV =
  "Date,Open,High,Low,Close,Volume\n" +
  "2026-05-01,10,11,9,10.5,1000\n" +
  "2026-05-04,10.5,12,10,11,900\n";

const YAHOO_JSON = JSON.stringify({
  chart: {
    result: [
      {
        timestamp: [Date.parse("2026-05-01T13:30:00Z") / 1000],
        indicators: { quote: [{ open: [10], high: [11], low: [9], close: [10.5] }] },
      },
    ],
  },
});

type Handler = (url: string) => Response;

function stubFetch(handler: Handler) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => handler(String(input)))
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const TWELVEDATA_JSON = JSON.stringify({
  meta: { symbol: "AAPL" },
  // Twelve Data returns NEWEST first — the parser must re-sort ascending.
  values: [
    { datetime: "2026-05-04", open: "10.5", high: "12", low: "10", close: "11" },
    { datetime: "2026-05-01", open: "10", high: "11", low: "9", close: "10.5" },
  ],
  status: "ok",
});

describe("fetchDailyHistory — Twelve Data primary (when a key is set)", () => {
  it("uses Twelve Data first, parses string OHLC and sorts ascending", async () => {
    vi.stubEnv("TWELVEDATA_API_KEY", "test-key");
    const urls: string[] = [];
    stubFetch((url) => {
      urls.push(url);
      return new Response(TWELVEDATA_JSON, { status: 200 });
    });
    const bars = await fetchDailyHistory("aapl", "2026-05-01", "2026-05-04");
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("api.twelvedata.com");
    expect(urls[0]).toContain("symbol=AAPL"); // UPPERCASE per invariant
    expect(urls[0]).toContain("apikey=test-key");
    expect(bars).toEqual([
      { time: "2026-05-01", open: 10, high: 11, low: 9, close: 10.5 },
      { time: "2026-05-04", open: 10.5, high: 12, low: 10, close: 11 },
    ]);
  });

  it("treats an HTTP-200 error body (rate limit) as failure and falls to Stooq", async () => {
    vi.stubEnv("TWELVEDATA_API_KEY", "test-key");
    stubFetch((url) => {
      if (url.includes("twelvedata")) {
        return new Response(
          JSON.stringify({ code: 429, message: "out of credits", status: "error" }),
          { status: 200 }
        );
      }
      if (url.includes("stooq.com")) return new Response(STOOQ_CSV, { status: 200 });
      throw new Error(`unexpected url ${url}`);
    });
    const bars = await fetchDailyHistory("AAPL", "2026-05-01", "2026-05-04");
    expect(bars).toHaveLength(2);
  });

  it("skips Twelve Data entirely when no key is configured", async () => {
    vi.stubEnv("TWELVEDATA_API_KEY", "");
    const urls: string[] = [];
    stubFetch((url) => {
      urls.push(url);
      return new Response(STOOQ_CSV, { status: 200 });
    });
    await fetchDailyHistory("AAPL", "2026-05-01", "2026-05-04");
    expect(urls.some((u) => u.includes("twelvedata"))).toBe(false);
    expect(urls[0]).toContain("stooq.com");
  });
});

describe("fetchDailyHistory — Stooq primary", () => {
  it("parses the CSV and requests the lowercased .us symbol", async () => {
    const urls: string[] = [];
    stubFetch((url) => {
      urls.push(url);
      return new Response(STOOQ_CSV, { status: 200 });
    });
    const bars = await fetchDailyHistory("AAPL", "2026-05-01", "2026-05-04");
    expect(urls[0]).toContain("stooq.com");
    expect(urls[0]).toContain("s=aapl.us"); // lowercase for Stooq ONLY
    expect(urls[0]).toContain("d1=20260501");
    expect(bars).toEqual([
      { time: "2026-05-01", open: 10, high: 11, low: 9, close: 10.5 },
      { time: "2026-05-04", open: 10.5, high: 12, low: 10, close: 11 },
    ]);
  });

  it("treats Stooq soft-failure bodies as failure and falls through to Yahoo", async () => {
    stubFetch((url) => {
      if (url.includes("stooq.com")) {
        // HTTP 200 + a text body — the classic quota soft-fail.
        return new Response("Exceeded the daily hits limit", { status: 200 });
      }
      if (url.includes("fc.yahoo.com")) {
        return new Response("not found", {
          status: 404,
          headers: { "set-cookie": "A3=abc123; Path=/; Domain=.yahoo.com" },
        });
      }
      if (url.includes("getcrumb")) return new Response("crumbXYZ", { status: 200 });
      if (url.includes("/v8/finance/chart/AAPL")) {
        expect(url).toContain("crumb=crumbXYZ");
        return new Response(YAHOO_JSON, { status: 200 });
      }
      throw new Error(`unexpected url ${url}`);
    });
    const bars = await fetchDailyHistory("AAPL", "2026-05-01", "2026-05-04");
    expect(bars).toHaveLength(1);
    expect(bars[0]).toEqual({ time: "2026-05-01", open: 10, high: 11, low: 9, close: 10.5 });
  });

  it("throws when both sources fail (the UI then shows אין נתונים)", async () => {
    stubFetch((url) => {
      if (url.includes("stooq.com")) return new Response("No data", { status: 200 });
      return new Response("blocked", { status: 429 });
    });
    await expect(fetchDailyHistory("ZZZZ", "2026-05-01", "2026-05-04")).rejects.toThrow();
  });
});
