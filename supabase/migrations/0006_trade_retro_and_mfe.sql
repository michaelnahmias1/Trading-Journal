-- ─────────────────────────────────────────────────────────────────────────────
-- Two per-trade journaling fields, both nullable so every existing row stays
-- valid and every derived number keeps working unchanged (they read as "—").
--
--   • retro_lesson       — a free-text lesson written AFTER the trade, the
--                          counterpart to `notes` (now "notes at the moment of
--                          entry"). Kept as a separate column so the in-the-heat
--                          note and the calm hindsight review never overwrite
--                          each other.
--   • max_favorable_price— the best price the position reached at any point
--                          while it was open (the high for a long, the low for a
--                          short). A raw PRICE, consistent with entry/exit/stop/
--                          target — the gross "max profit" and the capture
--                          efficiency are DERIVED from it in calculations.ts,
--                          never stored.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.trades
  add column if not exists retro_lesson        text,
  add column if not exists max_favorable_price numeric(18, 6) check (max_favorable_price > 0);
