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

## 4. Phase 2 — What changed and why

Final state: `npm test` → **49/49 green** (was 36) · `npm run build` → clean.
First-load JS: dashboard **212 kB → 109 kB**, setups **210 kB → 107 kB** (Recharts code-split); trades 178 kB, trade detail 179 kB (lightweight-charts loads only there, on demand).

### Bug fixes (each in its own commit with rationale)

| Finding | Fix |
|---|---|
| **H1** timeframe boundary timezone bug | `filterClosedByTimeframe` compares zero-padded calendar **date strings**; Jan-1 exits stay in the Year (tax) window in every timezone. New boundary tests (year/quarter/month). |
| **H2** partial-close entry-commission double count | New pure `remainingRoundTripCommission` (pro-rata remaining entry share + one exit); used by the portfolio breakdown, trade detail and trades list live net. Reduces to `2 × per-side` when nothing was closed — no change for the normal case. Tested. |
| **M1** FX cold-cache stampede | `/api/fx` claim losers with no usable cache wait 1.5 s and re-read before making their own provider call; the self-healing direct fetch remains as last resort, and the claim-release-on-failure behavior is untouched. |
| **M2** misleading missing-quotes copy | PortfolioPanel now says the positions are included at entry cost (they were never dropped). |
| **M6** unbounded quote fan-out | `/api/quote` caps at 50 symbols per request. |
| **(new)** anon could reach `close_trade_partial` RPC | Supabase default privileges grant EXECUTE to `anon` explicitly, so 0003's `revoke from public` didn't block it (the RPC still failed on `auth.uid()`, but was reachable). Migration `0005` revokes anon EXECUTE, locks trigger functions, pins `set_updated_at` search_path. **Applied to the live project.** |
| **L1** stale docs | README / `.env.example` / `market/types.ts` no longer claim mock prices exist; keys documented as configured, fallbacks as a safety net. |

### Features

1. **Allocation donut** (`AllocationDonut`, dashboard): Cash / Invested-long / Short-exposure by **entry cost basis**, sourced from the same `portfolioValue` decomposition as the panel (new display-only `shortExposureUsd/Ils` fields — never added to the total; unit-tested). Percentages on an FX-combined basis; per-slice USD+ILS on hover; zero slices dropped; all-cash, negative-cash, and FX-unavailable-with-mixed-currencies cases show explicit text instead of invented numbers. Slice palette CVD/contrast-validated against the dark surface.
2. **Trade tags** (migration `0004`, applied to the live project): `tags` (unique per user, case-insensitive) + `trade_tags` join, RLS owner-scoped with FK-ownership checks; cascade cleanup. Chips `TagInput` with autocomplete in add/edit forms (optional — fast path untouched); tag-count balloon on closed rows only (row tap/long-press unaffected); tag filter + per-tag Scoreboard via the existing `filterClosedByTimeframe` + `computeStats` respecting the global timeframe; tags CRUD in settings (rename/delete-with-confirm).
3. **Per-trade chart** (`TradeChart` + `/api/history`): lightweight-charts **v5** `BarSeries`, black bars on white, near-invisible grid, attribution logo visible; markers via `createSeriesMarkers` — buy = green up-arrow `belowBar`, sell = red down-arrow `aboveBar` (correct for shorts too), smaller markers for partial closes, dashed price lines at exact avg entry/exit; window = 10 trading sessions around the trade via pure, tested `trimToSessions`; Yahoo daily history with Stooq CSV as second real source; closed windows cache hard, open ones 5 min; failure → "אין נתונים". *Note: this sandbox's egress allowlist blocks both market hosts, so the source was verified against documented shapes and the production-proven quote patterns rather than live calls.*

### Performance

- Recharts code-split on dashboard **and** setups (measured above); lightweight-charts dynamic on trade detail only.
- Quote/FX polling pauses when the tab is hidden, resumes with an immediate pull on focus.
- Trades table renders in pages of 100 with a "show more" footer.
- Verified unchanged: parallel `Promise.all` server fetches, nav prefetch, optimistic-update + `router.refresh()` pattern, SW network-only for HTML/RSC, `staleTimes`.

### INVARIANTS re-verified

1 ✓ `calculations.ts` still pure (string building only; no I/O/Date.now) · 2 ✓ money precedence untouched (closed-trade formulas byte-identical; H2 touches only the *unrealized* friction estimate) · 3 ✓ broker model intact — short exposure is display-only, tested to never enter the total · 4 ✓ `sw.js` untouched · 5 ✓ no `useAutoRefresh`, no mount-time trades refetch (smoke test still green) · 6 ✓ symbols uppercased in the new history route/chart · 7 ✓ FX claim-release preserved (loser wait added *before* the last-resort fetch) · 8 ✓ no fabricated data anywhere new (chart shows "אין נתונים") · 9 ✓ history fetched server-side only · 10 ✓ RLS on both new tables; FX still display-only.

## 5. Round 2 — fixes from real-world usage

Final state: `npm test` → **52/52 green** · `npm run build` → clean.

### Fix 1 — Attach tags from the row menu
The row action menu (long-press / right-click / ⋯) gained a **תגיות** item opening `TagEditorModal` — the same chips input (autocomplete + create-on-type, case-insensitive dedupe) over the existing `tags`/`trade_tags` schema. Works for **open and closed** trades. Saves are optimistic (local link + newly-created-tag state) then reconciled with `router.refresh()`. The closed-row 🏷 balloon stays view-only.

### Fix 2 — Long-press reliability (the approach taken)
Rewritten on the **Pointer Events API** — one code path for touch and mouse:
- `pointerdown` starts a 500 ms timer and calls `setPointerCapture` on the row, so the gesture (including its eventual release) stays owned by the row; `pointermove` beyond 10 px or `pointerup`/`pointercancel` cancels it — scrolling can never open the menu.
- Text selection: rows keep `user-select:none` + `-webkit-touch-callout:none` + `touch-action:manipulation`; `contextmenu` is `preventDefault()`-ed; any selection the OS started anyway is cleared when the menu opens.
- **Click-through is killed by construction, not just by timing:** (a) pointer capture makes the opening press's release target the row, not the menu item that appeared under the finger; (b) menu items only respond to a **fresh tap** — a `pointerdown` that began *after* the menu opened (tracked via a backdrop `onPointerDown` flag, reset on open); (c) a 350 ms guard applies additionally to long-press opens. Opening via the ⋯ button or right-click doesn't arm the time guard (no finger is down).
- An always-visible **⋯ kebab** button on each row is the discoverable primary affordance; long-press remains as the secondary gesture.

### Fix 3 — Tag analytics moved to Setups
Trades keeps only the view-only balloon. Setups gained a "לפי תגית" section: tag select → `Scoreboard` + equity curve over `filterClosedByTimeframe(tagged, timeframe)` → `computeStats` — the same pure pipeline as the per-setup block, no new money math.

### Fix 4 — Chart "אין נתונים" root cause & fix
**Observed:** from this sandbox, direct calls to both `query1.finance.yahoo.com` and `stooq.com` return the sandbox proxy's own 403 ("Host not in allowlist") — the true upstream statuses could **not** be observed from here, and the deployed route requires an authenticated session. The diagnosis below is from code inspection + the providers' documented behavior; it matches the reported symptom exactly.
**Root cause:** the route led with the bare Yahoo v8 chart endpoint — unofficial, cookie+crumb-gated, and known to 401/429 datacenter IPs (Vercel serverless). Every request therefore fell to Stooq, and with **no caching** each chart open re-hit Stooq until its daily quota returned an HTTP-200 soft-failure text body → both sources "failed" → "אין נתונים" on every trade.
**Fix (cache-first pipeline):**
- `/api/history` checks `app_cache` (`hist_SYMBOL|from|to`) **before any network call**. Closed-trade windows are immutable → cached forever after one successful fetch; open-trade windows: 15-min TTL, stale-served if both sources fail (stale real data beats an error). Browser `Cache-Control` (7 d immutable / 5 min) makes re-opening a trade instant.
- **Stooq is now primary** (keyless, datacenter-friendly): daily CSV, lowercase+`.us` mapping (the only lowercase spot — UPPERCASE everywhere else), soft-failure bodies detected ("Exceeded the daily hits limit", "No data"/"brak danych", non-CSV) and treated as failures that fall through.
- **Yahoo is secondary**, now with a proper `fc.yahoo.com` cookie + `getcrumb` handshake (memoized 30 min per instance, invalidated on 401/403/429).
- Unit tests cover the CSV parse, symbol mapping, soft-fail fallthrough, and the both-fail path. The 10-sessions-each-side window logic is unchanged (already unit-tested).
- **Escalation option (not implemented):** if Stooq's quota still bites in practice, wire a keyed free daily-OHLC provider (e.g. Twelve Data, ~800 req/day free) behind an env var following the existing provider pattern.

### Fix 5 — Dashboard order
Portfolio panel → tax line → scoreboard → **allocation donut** → equity curve. Donut internals untouched.

### Round-2 manual test checklist
1. **Mobile long-press** on a row: no text selection while holding; menu opens with a haptic tick; releasing the finger over a menu item does NOT activate it; a second, deliberate tap does. Scrolling with a finger that started on a row never opens the menu.
2. **⋯ button** opens the same menu with a single tap; Edit / תגיות / Delete / Cancel all work.
3. **Attach tags:** long-press → תגיות → type "FOMO" → Enter → save. The chip shows immediately in the closed-row 🏷 balloon (closed trades) and survives a reload. Works on an open trade too.
4. **Setups screen:** "לפי תגית" section lists your tags; picking one shows its scoreboard + curve and follows the timeframe toggle. No tag UI remains on the Trades screen besides the balloon.
5. **Chart:** open trades on 2–3 symbols (e.g. AAPL, MSFT, TSLA) on the deployed site — black bars on white render with entry/exit arrows and price lines; re-opening the same trade is instant (no new /api/history network call; check DevTools). An unknown symbol shows "אין נתונים".
6. **Donut** sits directly above the equity curve at the bottom of the dashboard.

## 6. Round 3 — the same three bugs, fixed structurally

Final state: `npm test` → **55/55 green** · `npm run build` → clean.

### Chart "אין נתונים" — root cause finally OBSERVED, not inferred
Production evidence (queried the live Supabase): `app_cache` contained **zero
`hist_` rows** while the `fx_usd_ils` row (same table, same write pattern) was
fresh — i.e. `/api/history` **never once** fetched successfully in production,
despite the round-2 rewrite. Conclusion: BOTH keyless sources are dead from
shared serverless egress IPs — Stooq's per-IP daily quota is permanently
exhausted by every other app on the same IP, and Yahoo blocks datacenter IPs
even with the cookie+crumb handshake. No keyless source can fix this.
**Fix:** official keyed provider — **Twelve Data** (`TWELVEDATA_API_KEY`,
free ~800 req/day) as PRIMARY; behind the immutable cache each closed trade
costs one request ever. Stooq/Yahoo remain as fallbacks (Yahoo now also tries
bare when the handshake is blocked). Failures now propagate the real source
error to the UI (small LTR detail line under "אין נתונים") plus a **נסה שוב**
retry button. Entry/exit arrows shrunk to size 1 per spec ("חץ קטן").
**Action required once:** create a free key at twelvedata.com and set
`TWELVEDATA_API_KEY` in Vercel env, then redeploy.

### Long-press — ghost interactions killed by construction
Round 2 tried to out-guard the ghost click (fresh-tap tracking + 350ms
window); the guards themselves made items ignore fast legitimate taps ("needs
extra clicks") and the Android `contextmenu` path raced the timer and reset
the guard. Round 3 removes the whole guard system: the dwell only **arms** the
gesture (haptic tick at 500ms); the menu **opens on pointerup/pointercancel**,
30ms after the browser dispatched the press's tail click (swallowed by the
row). A finger can never be resting on a menu that doesn't exist yet, so menu
items are plain buttons — first tap acts. `contextmenu` is preventDefault-ed
always and opens the menu only for real mouse right-clicks (a touch press in
flight is left to the pointer path). Text selection is now impossible at the
root: `globals.css` sets `user-select:none` + `-webkit-touch-callout:none` on
`html, body` (inputs/textareas opt back in) — the app chrome is tap-first.

### Tag picker covering the save button
`TagInput`'s suggestion list was an `absolute` overlay dropping over whatever
sat under the input — in `TagEditorModal` that's the שמירה button. Rewritten
IN-FLOW: existing tags render as one-tap "+ name" chips below the input
(pushing the button down, never covering it), and a visible **+ הוסף** button
commits typed text (no reliance on the mobile Enter key). Tapping chips keeps
the input focused so several tags go in without the keyboard bouncing. The
modal got `max-h-[85dvh] overflow-y-auto` so short screens/keyboards scroll.

### Round-3 manual test checklist
1. **Chart**: after setting `TWELVEDATA_API_KEY` and redeploying, open any
   trade → black bars on white, small green כניסה arrow, red יציאה arrow.
   Re-opening is instant (cache). Without the key you now see WHICH source
   failed and why under "אין נתונים", plus a working "נסה שוב".
2. **Long-press** a row: hold ~0.5s (tick vibration on Android), lift → menu
   opens. No text selection anywhere, nothing gets clicked by the opening
   press, and every menu item responds to its FIRST tap. Scrolling never opens
   the menu; row tap still navigates; ⋯ and right-click still work.
3. **Tags**: row menu → תגיות → existing tags are tappable "+ chips", typing
   shows a "+ הוסף" button, and the שמירה button is always visible below.

## 7. Manual test checklist — round 1 (for the human)

1. **Dashboard**: donut shows Cash/Long(/Short) with sane percentages; hover shows $ and ₪; with no open positions → 100% cash; portfolio total unchanged vs before.
2. **Tags — create**: add a trade with a new tag typed into the form (Enter commits a chip); the tag appears in Settings → תגיות and autocompletes next time.
3. **Tags — list**: close a trade, confirm the 🏷 button appears on its row and the balloon lists its tags; open trades show no button; long-press edit/delete still works.
4. **Tags — stats**: on "סגורות", pick a tag in the dropdown → scoreboard shows that tag's stats and follows the timeframe toggle; "כל התגיות" clears it.
5. **Tags — manage**: rename a tag in settings (reflects on trades); delete one (confirm dialog; removed from trades).
6. **Chart**: open a closed trade → black OHLC bars on white, green entry arrow below its bar, red exit arrow above (reversed for a short), dashed lines at entry/exit prices, ~10 sessions padding each side, TradingView logo visible. A trade on an unknown symbol shows "אין נתונים". An open trade shows entry arrow through today.
7. **Partial closes**: a scaled-out trade shows small "מימוש" markers on the tranche dates.
8. **FX/quotes**: background the tab ≥1 min — no /api/quote calls in the network log; foreground → immediate refresh.
9. **PWA**: navigation between screens is instant; no refresh loops; installed app still loads fresh HTML after this deploy.
