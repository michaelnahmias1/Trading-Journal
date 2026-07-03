-- ─────────────────────────────────────────────────────────────────────────────
-- Function hardening (from the Supabase security advisor).
--
-- Supabase grants EXECUTE on new functions to anon/authenticated via DEFAULT
-- PRIVILEGES, so 0003's `revoke … from public` did NOT remove the explicit
-- anon grant on close_trade_partial — anon could reach the RPC (it then fails
-- on the auth.uid() ownership check, but it should be unreachable outright).
-- Trigger-only functions need no API-role EXECUTE at all, and set_updated_at
-- gets a pinned search_path (advisor lint 0011).
-- ─────────────────────────────────────────────────────────────────────────────

alter function public.set_updated_at() set search_path = public;

revoke execute on function public.close_trade_partial(uuid, numeric, numeric, date, numeric)
  from anon;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;
