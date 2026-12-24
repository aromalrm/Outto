-- R7b: OAuth 2.1 for the MCP server, so Claude, ChatGPT and other MCP clients connect with a
-- sign-in and a consent screen instead of a pasted API key. Public clients only, PKCE (S256)
-- required, dynamic client registration open. Tokens are stored as SHA-256 hashes.

create table public.oauth_clients (
  client_id text primary key,
  client_name text check (char_length(client_name) <= 120),
  client_uri text check (char_length(client_uri) <= 500),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- one-time codes from the consent screen, good for 10 minutes
create table public.oauth_codes (
  code_hash text primary key,
  client_id text not null references public.oauth_clients (client_id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  resource text,
  scope text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- a person's approval of a client in one workspace: the current access and refresh tokens
create table public.oauth_grants (
  id uuid primary key default gen_random_uuid(),
  client_id text not null references public.oauth_clients (client_id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  scope text,
  resource text,
  access_hash text not null unique,
  access_expires_at timestamptz not null,
  refresh_hash text not null unique,
  -- a refresh token used twice means it leaked: the grant is revoked
  previous_refresh_hash text unique,
  refresh_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index oauth_grants_user_idx on public.oauth_grants (user_id);

alter table public.oauth_clients enable row level security;
alter table public.oauth_codes enable row level security;
alter table public.oauth_grants enable row level security;

-- people see and revoke their own connected apps; everything else is the server's
create policy own_read on public.oauth_grants for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_revoke on public.oauth_grants for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.oauth_clients, public.oauth_codes, public.oauth_grants from anon, authenticated;
grant select (id, client_id, workspace_id, scope, created_at, last_used_at, revoked_at) on public.oauth_grants to authenticated;
grant update (revoked_at) on public.oauth_grants to authenticated;
grant all on public.oauth_clients, public.oauth_codes, public.oauth_grants to service_role;

/* The client's name for the Connected apps list, without exposing the clients table. */
create or replace function public.my_oauth_apps() returns table (
  id uuid, client_name text, client_uri text, workspace_id uuid, workspace_name text, created_at timestamptz, last_used_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select g.id, c.client_name, c.client_uri, g.workspace_id, w.name, g.created_at, g.last_used_at
  from oauth_grants g join oauth_clients c on c.client_id = g.client_id join workspaces w on w.id = g.workspace_id
  where g.user_id = auth.uid() and g.revoked_at is null and g.refresh_expires_at > now()
  order by g.created_at desc;
$$;
revoke all on function public.my_oauth_apps() from public, anon;
grant execute on function public.my_oauth_apps() to authenticated;
