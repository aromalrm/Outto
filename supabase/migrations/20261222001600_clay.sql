/*
 * Clay subroutines (phase 6). A subroutine is a Clay table with a webhook source: Outto posts leads to it,
 * and the table's last column (HTTP API) posts the enriched row back to the run's callback URL.
 * The webhook URL and optional auth token are kept in Supabase Vault; only the service role reads them.
 */
create table if not exists public.clay_subroutines (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  description text check (length(description) <= 500),
  secret_id uuid not null,
  created_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.clay_runs (
  id uuid primary key default gen_random_uuid(),
  subroutine_id uuid references public.clay_subroutines (id) on delete set null,
  subroutine_name text not null,
  created_by uuid references public.users (id),
  lead_ids uuid[] not null,
  token_hash text not null,
  sent int not null default 0,
  failed int not null default 0,
  received int not null default 0,
  error text,
  created_at timestamptz not null default now(),
  last_result_at timestamptz,
  expires_at timestamptz not null default now() + interval '30 days'
);
create index if not exists clay_runs_created on public.clay_runs (created_at desc);

alter table public.clay_subroutines enable row level security;
alter table public.clay_runs enable row level security;
drop policy if exists members_read on public.clay_subroutines;
create policy members_read on public.clay_subroutines for select to authenticated using ((select public.is_member()));
drop policy if exists members_read on public.clay_runs;
create policy members_read on public.clay_runs for select to authenticated using ((select public.is_member()));
-- every write goes through the server with the service role
revoke insert, update, delete on public.clay_subroutines, public.clay_runs from authenticated, anon;
-- secret_id is never readable by clients (a column revoke alone does nothing under a table grant)
revoke select on public.clay_subroutines from authenticated, anon;
grant select (id, name, description, created_by, created_at, updated_at) on public.clay_subroutines to authenticated;
revoke all on public.clay_runs from anon;

create or replace function public.clay_save_subroutine(p_id uuid, p_name text, p_description text, p_url text, p_token text, p_user uuid)
returns uuid language plpgsql security definer set search_path = public, vault as $$
declare v_secret uuid; v_id uuid;
begin
  if p_id is null then
    v_secret := vault.create_secret(jsonb_build_object('url', p_url, 'token', p_token)::text, 'clay_' || gen_random_uuid()::text, 'Clay subroutine webhook');
    insert into clay_subroutines (name, description, secret_id, created_by) values (p_name, p_description, v_secret, p_user) returning id into v_id;
    return v_id;
  end if;
  select secret_id into v_secret from clay_subroutines where id = p_id;
  if v_secret is null then raise exception 'subroutine not found'; end if;
  update clay_subroutines set name = p_name, description = p_description, updated_at = now() where id = p_id;
  if p_url is not null then
    perform vault.update_secret(v_secret, jsonb_build_object('url', p_url, 'token', p_token)::text);
  end if;
  return p_id;
end $$;

create or replace function public.clay_subroutine_target(p_id uuid) returns jsonb
language sql stable security definer set search_path = public, vault as $$
  select d.decrypted_secret::jsonb from clay_subroutines s join vault.decrypted_secrets d on d.id = s.secret_id where s.id = p_id;
$$;

create or replace function public.clay_delete_subroutine(p_id uuid) returns void
language plpgsql security definer set search_path = public, vault as $$
declare v_secret uuid;
begin
  delete from clay_subroutines where id = p_id returning secret_id into v_secret;
  if v_secret is not null then delete from vault.secrets where id = v_secret; end if;
end $$;

/* Counts one result for a run, atomically. */
create or replace function public.clay_count_result(p_run uuid) returns void
language sql security definer set search_path = public as $$
  update clay_runs set received = received + 1, last_result_at = now() where id = p_run;
$$;

revoke all on function public.clay_save_subroutine(uuid, text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.clay_subroutine_target(uuid) from public, anon, authenticated;
revoke all on function public.clay_delete_subroutine(uuid) from public, anon, authenticated;
revoke all on function public.clay_count_result(uuid) from public, anon, authenticated;
grant execute on function public.clay_save_subroutine(uuid, text, text, text, text, uuid) to service_role;
grant execute on function public.clay_subroutine_target(uuid) to service_role;
grant execute on function public.clay_delete_subroutine(uuid) to service_role;
grant execute on function public.clay_count_result(uuid) to service_role;
