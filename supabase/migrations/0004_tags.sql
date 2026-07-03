-- ─────────────────────────────────────────────────────────────────────────────
-- tags + trade_tags — free-form behavioral/contextual labels on trades.
--
-- Tags are a SECONDARY dimension, separate from setups (strategies): setups are
-- the strategy/edge scoreboard; tags annotate behavior/context ("FOMO",
-- "earnings", …) to extract lessons later. Additive and non-destructive.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.tags (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null check (length(btrim(name)) > 0),
  created_at timestamptz not null default now()
);

-- Unique per user, case-insensitively — "fomo" and "FOMO" are the same tag.
create unique index if not exists tags_user_name_ci_idx
  on public.tags (user_id, lower(name));
create index if not exists tags_user_id_idx on public.tags (user_id);

-- Many-to-many join. Deleting a trade or a tag cleans up its join rows (FKs).
create table if not exists public.trade_tags (
  trade_id   uuid not null references public.trades (id) on delete cascade,
  tag_id     uuid not null references public.tags (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (trade_id, tag_id)
);

create index if not exists trade_tags_user_id_idx on public.trade_tags (user_id);
create index if not exists trade_tags_tag_id_idx on public.trade_tags (tag_id);

-- ── Row-Level Security — owner-scoped, same pattern as every other table. ─────
alter table public.tags       enable row level security;
alter table public.trade_tags enable row level security;

drop policy if exists "tags_all_own" on public.tags;
create policy "tags_all_own" on public.tags
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "trade_tags_all_own" on public.trade_tags;
create policy "trade_tags_all_own" on public.trade_tags
  for all using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    -- Belt & braces: the joined trade and tag must belong to the caller too, so
    -- a row can never link another user's trade or tag even with a forged id.
    and exists (select 1 from public.trades t where t.id = trade_id and t.user_id = auth.uid())
    and exists (select 1 from public.tags g where g.id = tag_id and g.user_id = auth.uid())
  );
