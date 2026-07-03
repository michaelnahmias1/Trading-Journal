# AUDIT — Trading Journal (Phase 0)

Baseline at audit time: `npm test` → 36/36 green · `npm run build` → clean.
First-load JS: dashboard 212 kB, setups 210 kB (static Recharts import), trades 174 kB.

---

## 1. Architecture map

### Routes (App Router)

| Route | Type | Data | Notes |
|---|---|---|---|
| `/` | server | — | redirect → `/dashboard` |
| `/login` | client | Supabase auth (browser) | email/password, signin/signup |
| `/(app)/dashboard` | server → `DashboardClient` | `Promise.all(getTrades, getProfile, getTradeCloses)`; `force-dynamic` | portfolio, tax line, scoreboard, equity curve |
| `/(app)/trades` | server → `TradesClient` | `Promise.all(trades, strategies, profile, closes)`; `force-dynamic` | optimistic list; long-press edit/delete |
| `/(app)/trades/[id]` | server | `Promise.all(trade, strategies, closes)`; `force-dynamic` | closed: realized breakdown; open: `OpenTradePanel` (live) + `CloseTradeForm` (partial closes via RPC) |
| `/(app)/setups` | server → `SetupsClient` | trades + strategies | per-setup stats via the same `computeStats` |
| `/(app)/settings` | server → `SettingsClient` | profile + strategies | capital, default commission, setups CRUD |
| `/api/quote` | route handler | Finnhub (key) → Yahoo/Stooq fallback | auth-gated; symbols normalized UPPERCASE |
| `/api/fx` | route handler | exchangerate.host (key) → Yahoo/Frankfurter | auth-gated; ≤3/day via atomic claim in `app_cache` |
| `/auth/signout` | route handler | — | POST → redirect 303 |

### Data flow

- **Server is the source of truth for the trades list.** Pages are `force-dynamic`; mutations do optimistic update + explicit `router.refresh()`. No mount-time client refetch (regression-guarded by `TradesClient.smoke.test.tsx`).
- **Live quotes/FX**: `useLiveQuotes(symbols)` polls `/api/fx` + `/api/quote` every 30 s after first paint. Missing prices stay missing ("אין נתונים"), never fabricated.
- **Money math** lives exclusively in the pure `src/lib/calculations.ts` (unit-tested). FX only enters portfolio display, never trade statistics.
- **Timeframe**: one global toggle persisted in `localStorage` (`useTimeframe`), respected by dashboard + setups.
- **PWA**: `public/sw.js` — network-only for navigations/RSC/API; cache-first only for content-hashed `/_next/static/` and icons. Middleware skips prefetch requests and `/api/*`.

### DB (Supabase, RLS on every table)

- `profiles` (1:1 auth.users), `strategies`, `trades`, `trade_closes` — all RLS-scoped to `auth.uid()`.
- `app_cache` — global non-sensitive KV (FX claim cache), readable/writable by any signed-in user.
- RPC `close_trade_partial` — security definer, ownership-checked, row-locked, weighted-average exit stamp on full close; EXECUTE revoked from PUBLIC.

---

## 2. Prioritized findings

### High

- **H1 — Timeframe boundary is timezone-fragile (tax-year reset).** `filterClosedByTimeframe` compares `new Date(t.exit_date)` (a `YYYY-MM-DD` string → parsed as **UTC midnight**) against `new Date(y, 0, 1)` (**local** midnight). For a user west of UTC, a trade exited on Jan 1 is excluded from the Year view (UTC midnight Jan 1 < local midnight Jan 1); the month/quarter windows share the bug. Israel (UTC+2/3) happens to work today, which is why it hasn't bitten. Fix: compare calendar **date strings** (`exit_date` is a DATE column) against a locally-built `YYYY-MM-DD` start — purely lexicographic, timezone-proof, still pure. Add tests with west-of-UTC boundaries.
- **H2 — Live net on partially-closed positions double-counts the entry commission.** Realized tranches (`realizedNetFromCloses`) each carry a **pro-rata share** of the single entry commission. But the live unrealized net on the *remaining* quantity (`nativeBreakdown` in `calculations.ts`, `OpenTradePanel`, `TradesClient.liveNet`) charges the full `2 × commission_per_side` — i.e. the whole entry commission again, plus a full exit commission, even though part of the entry commission was already consumed by the tranches. "Net if I liquidate now" is overstated friction ⇒ understated value. Fix: new pure helper `remainingRoundTripCommission(trade, closes) = per_side × (remaining/quantity) + per_side` (reduces to `2 × per_side` when nothing was closed, so nothing changes for the normal case), used by all three call sites. Tested.

### Medium

- **M1 — FX cold-cache stampede.** In `/api/fx`, a claim **loser** that finds no usable cached payload falls through to a direct `refreshAndStore()` (line ~129). On a first-ever fetch (or an invalid payload) N concurrent callers each hit the provider — the ≤3/day budget can be breached in one burst. Fix: loser re-reads the cache once after a short bounded delay before resorting to the direct fetch (keeps the self-healing property if the claim winner died; avoids the common-case duplicate call).
- **M2 — Misleading "missing symbols" copy.** `PortfolioPanel` says missing-price positions "לא נכללו בשווי", but `nativeBreakdown` deliberately keeps them at entry cost (break-even). The number is right; the sentence is wrong. Fix copy.
- **M3 — After a full close via tranches, per-tranche commissions are ignored by statistics.** The parent's stats use `2 × commission_per_side` regardless of what each tranche actually paid. This is the documented money model (INVARIANT 2) so it is **not changed** — noted as a known modeling simplification.
- **M4 — Polling continues when the tab is hidden.** `useLiveQuotes` keeps hitting `/api/quote` + `/api/fx` every 30 s in a backgrounded tab. Fix in the performance pass (`visibilitychange` pause/resume).
- **M5 — Recharts is statically imported** by `DashboardClient`/`SetupsClient` → ~40 kB gz on those routes' first load. Fix: `next/dynamic` lazy load (performance pass), also required for the new donut and trade chart.
- **M6 — `/api/quote` accepts an unbounded symbols list.** Any authenticated user could request hundreds of symbols per call. Cap it (defense-in-depth; single-user today).

### Low

- **L1 — README / `.env.example` claim "mock prices until keys are set".** The mock is gone (real Yahoo/Stooq/Frankfurter fallbacks, never fabricated). Update docs; also `src/lib/market/types.ts` header comment still mentions the mock.
- **L2 — Scoreboard totals & TaxLine sum mixed-currency trades under a "$" label.** Documented "USD statistics" scope in the README; unchanged, just noted.
- **L3 — Setup delete has no confirmation** (trades keep working — `strategy_id` becomes null). Left as-is (mirrors current UX); tag delete (new) will confirm.
- **L4 — `useTimeframe` initial render flashes the default** before `localStorage` loads. Cosmetic; left.
- **L5 — Trades list renders all rows.** Fine for hundreds; add a cheap "show more" pagination in the performance pass so thousands stay smooth (no virtualization dependency).

### RLS review

`profiles` / `strategies` / `trades` / `trade_closes`: all owner-scoped for select/insert/update/delete — correct. `app_cache`: shared by design, non-sensitive. `close_trade_partial`: security definer but re-checks `user_id = auth.uid()` and revokes PUBLIC execute — correct. New `tags` / `trade_tags` tables get the same owner-scoped RLS pattern.

---

## 3. Implementation plan

### Order (per execution protocol)

1. Fix H1 + H2 (with new unit tests), M1, M2, M6 → verify.
2. Feature 1 — allocation donut → verify.
3. Feature 2 — tags (migration + UI + per-tag stats) → verify.
4. Feature 3 — trade chart (`lightweight-charts` v5 + `/api/history`) → verify.
5. Performance pass (M4, M5, L5, lazy charts) → verify.
6. Docs cleanup (L1), Phase 2 self-review, update this file.

### Feature 1 — Allocation donut

- Extend `PortfolioValue` with `shortExposureUsd/Ils` (Σ `entry_price × remaining` over open shorts) computed inside the **same** `nativeBreakdown` — one decomposition, donut and panel can never disagree. Shorts still contribute **nothing** to the total (INVARIANT 3); the new fields are display-only. Unit tests added.
- New `AllocationDonut` client component (Recharts `PieChart`, lazy-loaded): slices Cash / Invested (Long) / Short exposure, percentages computed on the FX-combined value (percentages are identical in either currency); tooltip shows both $ and ₪ amounts. Zero slices dropped; all-cash → 100% cash; FX unavailable + mixed currencies → "אין נתונים" (never a fabricated conversion); negative cash → donut hidden with an explanatory note (a donut can't honestly show a negative slice).

### Feature 2 — Tags

- **Migration `0004_tags.sql`** (additive):
  - `tags(id, user_id, name, created_at)` + unique index on `(user_id, lower(name))`, RLS `auth.uid() = user_id`.
  - `trade_tags(trade_id, tag_id, user_id, created_at)`, PK `(trade_id, tag_id)`, FKs `on delete cascade` to trades & tags, RLS `auth.uid() = user_id` (+ ownership enforced via FK joins on insert policy).
- `data.ts`: `getTags()`, `getTradeTags()`. `types.ts`: `Tag`, `TradeTag`.
- **`TagInput` chips component** (Enter/comma commits, autocomplete from existing tags, case-insensitive dedupe) in `AddTradeForm` + `EditTradeModal`; saving reconciles the join rows (insert missing, delete removed). Optional — zero added friction when unused.
- **Trades list**: small tag-count button on **closed** rows only (stopPropagation so row navigation/long-press are untouched) → anchored popover listing the trade's tags.
- **Tag filter + stats**: a tag select over the closed list; when active, a stats panel feeds the tag-filtered set through the existing `filterClosedByTimeframe` + `computeStats` (no new money math), with the global `TimeframeToggle`.
- **Settings**: tags CRUD (rename via inline prompt, delete with confirm), mirroring setups.

### Feature 3 — Per-trade chart

- New dep: `lightweight-charts` (v5, ~45 kB), dynamically imported client-only.
- **`/api/history?symbol=&from=&to=`**: auth-gated route handler; symbol UPPERCASE; Yahoo v8 chart `interval=1d` (same headers/patterns as `yahoo.ts`); normalized to `{ time, open, high, low, close }[]`; `Cache-Control` long for windows that end in the past (immutable once closed), short TTL otherwise. Errors → non-200 → UI shows "אין נתונים"; never fabricated bars.
- **`TradeChart`**: `BarSeries` with `upColor/downColor #000` on white layout, black text, near-invisible grid, attribution logo left on. Fetches a calendar-padded range, trims to **10 trading sessions** before the entry bar and after the exit bar (open trades: through the latest bar). `createSeriesMarkers` (v5 API): green `arrowUp belowBar` at entry, red `arrowDown aboveBar` at exit (weighted-average exit date on the parent), smaller markers per partial close; `createPriceLine` at avg entry & exit. Skeleton loading state with fixed height (no layout shift).

### Performance pass

- Lazy-load Recharts (`EquityCurveChart`, donut) + `lightweight-charts` via `next/dynamic`.
- `useLiveQuotes`: pause interval on `document.hidden`, refresh immediately on `visibilitychange` → visible.
- "Show more" pagination on the trades table (initial 100 rows).
- Server fetches already parallel (`Promise.all` everywhere); nav prefetch already on; SW/staleTimes verified unchanged.

---

*(Phase 2 note — "What changed and why" + manual test checklist is appended after implementation.)*
