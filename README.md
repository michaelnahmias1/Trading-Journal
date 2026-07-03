# Trading Journal

A personal **swing-trading journal** — a *mirror* that reflects, clearly, where you
stand now versus your past self. It is a **pure measurement tool**, not a trade
gatekeeper, a learning platform, or a discipline tracker.

Two quality axes only:

1. **Fidelity** — it reflects real, net, after-tax money, accurately.
2. **Low friction** — logging a trade takes seconds.

## The money model

Three layers, kept separate (all math lives in one pure, unit-tested module:
`src/lib/calculations.ts`):

1. **Gross** — `(sell − buy) × qty`, direction-adjusted, native currency. No
   commissions, no tax. Measures trading skill; always visible.
2. **Net** — tax is on profit **after commissions**, and commission is charged
   **twice** (entry + exit):
   `net = 0.75 × (gross − 2 × commission_per_side)`
3. **Tax balance** — a separate rolling line. **Positive = you owe** the state,
   **negative = accrued credit** (tax shield from losses). Conceptually resets
   Jan 1 (the "Year" view shows that balance).

**Portfolio value** = `initial_capital + Σ net realized + net unrealized`, always
**net** (a 25% provision is applied to unrealized P&L too). Shown in **both ILS and
USD**; the two figures breathe with FX in **opposite directions** — that gap is
currency, not trading. **FX never enters trade-level statistics.**

**Statistics** are all **gross** (they measure the trader) except **Profit Factor**,
shown twice (gross & net) — the gap is the cost of friction. **Average R** is
aggregate only, never per-trade.

> Current scope: **stocks only, USD statistics**. Crypto and multi-currency stats
> are deferred but the seams (`asset_type`, the market-data interface) anticipate them.

## Tech stack

- **Next.js** (App Router, TypeScript) — deploy on Vercel (Hobby tier)
- **Supabase** — Postgres, Auth (email + password), Storage, Row-Level Security
- **Recharts** (equity curve + allocation donut, lazy-loaded) and
  **TradingView Lightweight Charts v5** (per-trade daily chart, lazy-loaded)
- **Vitest** for the calculations tests
- Market data behind a swappable interface: **Finnhub** (quotes, key configured
  in production) + a **separate** FX API (exchangerate.host, ≤3 calls/day via a
  shared DB cache). A keyless Yahoo/Stooq/Frankfurter fallback acts as a safety
  net. Daily history for the trade chart comes from **Twelve Data**
  (`TWELVEDATA_API_KEY`, free tier) with Stooq/Yahoo as keyless fallbacks —
  the keyless pair is blocked/quota-exhausted from shared serverless IPs, so
  the key is required in practice for the chart.
  **There are no mock prices** — when a source is unavailable the UI says
  "אין נתונים"; values are never invented. All external calls go through
  server-side route handlers (`/api/quote`, `/api/fx`, `/api/history`) — keys
  never reach the browser.

## Getting started

### 1. Install

```bash
npm install
```

### 2. Create a Supabase project

1. Create a project at [supabase.com](https://supabase.com).
2. Run the migrations in **SQL Editor**, in order: paste each file under
   `supabase/migrations/` (0001 → 0005) and run it. Together they create the
   `profiles`, `strategies`, `trades`, `trade_closes`, `tags`, `trade_tags`
   and `app_cache` tables, all RLS policies, the partial-close RPC, and a
   trigger that auto-creates a profile row on signup.
3. (Optional) Under **Authentication → Providers → Email**, disable
   "Confirm email" for the smoothest single-user signup.

### 3. Environment variables

```bash
cp .env.example .env.local
```

Fill in:

- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` — from Supabase
  **Settings → API**.
- `FINNHUB_API_KEY` and `EXCHANGERATE_API_KEY` — configured in production. If a
  key is missing the app falls back to the keyless Yahoo/Stooq/Frankfurter
  sources (real data, possibly delayed); **there are no mock prices** — an
  unreachable source shows "אין נתונים".
- `TWELVEDATA_API_KEY` — daily OHLC for the per-trade chart. Free key at
  [twelvedata.com](https://twelvedata.com) (~800 req/day; the immutable DB
  cache means each closed trade is fetched once, ever). Without it the chart
  falls back to Stooq/Yahoo, which usually fail from datacenter IPs.

### 4. Run

```bash
npm run dev      # http://localhost:3000
npm test         # run the calculations test suite
npm run build    # production build
```

Sign up, then go to **Settings** to set your initial capital (USD + ILS), a default
commission, and your setups. Then start logging trades.

## Deploy to Vercel

1. Push to GitHub; import the repo in Vercel.
2. Add the same environment variables in **Project → Settings → Environment
   Variables** (do **not** prefix the market-data keys with `NEXT_PUBLIC`).
3. Push to `main` → auto-deploy.

## Project structure

```
src/
  lib/
    calculations.ts        # the pure heart — all P&L / tax / R / FX math
    calculations.test.ts   # unit tests (tax shield, gross-vs-net, portfolio…)
    chartWindow.ts         # pure session-window trimming for the trade chart
    tags.ts                # tag normalization + trade↔tag reconciliation
    types.ts               # domain types
    format.ts              # money / percent formatting
    data.ts                # server-side Supabase queries (RLS-scoped)
    supabase/              # browser + server clients, session middleware
    market/                # PriceProvider / FxProvider interface + live sources
  components/              # Scoreboard, EquityCurveChart, AllocationDonut,
                           # TradeChart, TagInput, …
  app/
    login/                 # email + password auth
    (app)/
      dashboard/           # portfolio, allocation donut, tax line, scoreboard
      trades/              # fast add-trade form + list (tags, filters) + detail
      setups/              # aggregate verdict + per-setup diagnostic
      settings/            # capital, default commission, setups + tags CRUD
    api/quote, api/fx,     # server-side market data (keys never hit the
    api/history            # browser); history feeds the per-trade chart
supabase/migrations/       # SQL schema + RLS (0001…0005)
```
