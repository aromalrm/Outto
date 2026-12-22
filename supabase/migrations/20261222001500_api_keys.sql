/*
 * API keys (phase 6) for the REST API and MCP server. A key acts as the person who made it.
 * Only a SHA-256 hash is stored; the key is shown once. Each person sees and revokes their own keys;
 * admins can see and revoke everyone's.
 */
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  prefix text not null,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists api_keys_user on public.api_keys (user_id);

alter table public.api_keys enable row level security;
drop policy if exists own_or_admin_read on public.api_keys;
create policy own_or_admin_read on public.api_keys for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists own_insert on public.api_keys;
create policy own_insert on public.api_keys for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_member()));
drop policy if exists own_or_admin_revoke on public.api_keys;
create policy own_or_admin_revoke on public.api_keys for update to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()))
  with check (user_id = (select auth.uid()) or (select public.is_admin()));

-- only revoked_at may change after creation
revoke update on public.api_keys from authenticated;
grant update (revoked_at) on public.api_keys to authenticated;
