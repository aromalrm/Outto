-- R5a: organizations (the agency, billing owner) -> workspaces (one per client).
-- Every row of every tenant table belongs to one workspace. Signed-in requests see only the
-- current workspace: the one named in the x-outto-workspace request header (API keys), else the
-- user's last-used workspace, else the first one they can open. Admins open every workspace of
-- their organization; members open the workspaces they're given.

-- ------------------------------------------------------------------ organizations, workspaces
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index workspaces_org_idx on public.workspaces (organization_id);

alter table public.users
  add column organization_id uuid references public.organizations (id),
  add column last_workspace_id uuid references public.workspaces (id) on delete set null;
create index users_org_idx on public.users (organization_id);
create index users_last_workspace_idx on public.users (last_workspace_id);

-- members (not admins) see only the workspaces listed here
create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members (user_id);

alter table public.invites
  add column organization_id uuid references public.organizations (id) on delete cascade,
  add column workspace_ids uuid[] not null default '{}';

-- ------------------------------------------------------------------ helpers
create or replace function public.my_organization_id() returns uuid
language sql stable security definer set search_path = public as $$
  select organization_id from users where id = auth.uid() and active;
$$;

create or replace function public.can_access_workspace(p_ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from users u join workspaces w on w.organization_id = u.organization_id
    where u.id = auth.uid() and u.active and w.id = p_ws
      and (u.role = 'admin' or exists (select 1 from workspace_members m where m.workspace_id = w.id and m.user_id = u.id))
  );
$$;

create or replace function public.current_workspace_id() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  v_user users%rowtype;
  v_hdr text;
  v_ws uuid;
begin
  select * into v_user from users where id = auth.uid() and active;
  if not found then return null; end if;
  begin
    v_hdr := current_setting('request.headers', true)::json ->> 'x-outto-workspace';
  exception when others then
    v_hdr := null;
  end;
  if v_hdr is not null then
    -- a workspace named explicitly (an API key's) is that one or none, never a fallback
    if v_hdr ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and can_access_workspace(v_hdr::uuid) then
      return v_hdr::uuid;
    end if;
    return null;
  end if;
  if v_user.last_workspace_id is not null and can_access_workspace(v_user.last_workspace_id) then
    return v_user.last_workspace_id;
  end if;
  select w.id into v_ws from workspaces w
  where w.organization_id = v_user.organization_id and w.archived_at is null and can_access_workspace(w.id)
  order by w.created_at limit 1;
  return v_ws;
end $$;

-- admin of their own organization
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from users where id = auth.uid() and active and role = 'admin' and organization_id is not null);
$$;

revoke execute on function public.my_organization_id() from public, anon;
revoke execute on function public.can_access_workspace(uuid) from public, anon;
revoke execute on function public.current_workspace_id() from public, anon;
grant execute on function public.my_organization_id() to authenticated, service_role;
grant execute on function public.can_access_workspace(uuid) to authenticated, service_role;
grant execute on function public.current_workspace_id() to authenticated, service_role;

-- ------------------------------------------------------------------ workspace_id everywhere
-- top-level tables: a signed-in insert lands in the current workspace; service-role code passes it
do $$
declare t text;
begin
  foreach t in array array['leads', 'companies', 'lead_lists', 'campaigns', 'sender_accounts', 'suppressions', 'integrations',
                           'clay_subroutines', 'api_keys', 'saved_prompts', 'connect_requests',
                           'campaign_steps', 'enrollments', 'lead_list_members', 'tasks', 'drafts', 'conversations', 'messages',
                           'hubspot_sync', 'meetings', 'clay_runs', 'inbox_ignored_chats', 'events'] loop
    execute format('alter table public.%I add column workspace_id uuid references public.workspaces (id) on delete cascade', t);
    execute format('alter table public.%I alter column workspace_id set default public.current_workspace_id()', t);
    execute format('create index %I on public.%I (workspace_id)', t || '_workspace_idx', t);
  end loop;
  -- events may be logged with nothing to tie them to a workspace; those stay invisible
  foreach t in array array['leads', 'companies', 'lead_lists', 'campaigns', 'sender_accounts', 'suppressions', 'integrations',
                           'clay_subroutines', 'api_keys', 'saved_prompts', 'connect_requests',
                           'campaign_steps', 'enrollments', 'lead_list_members', 'tasks', 'drafts', 'conversations', 'messages',
                           'hubspot_sync', 'meetings', 'clay_runs', 'inbox_ignored_chats'] loop
    execute format('alter table public.%I alter column workspace_id set not null', t);
  end loop;
end $$;

-- child rows take their parent's workspace, whoever inserts them; a mismatch is refused
create or replace function public.set_child_workspace() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  other uuid;
begin
  case tg_table_name
    when 'campaign_steps' then select workspace_id into v from campaigns where id = new.campaign_id;
    when 'enrollments' then
      select workspace_id into v from campaigns where id = new.campaign_id;
      select workspace_id into other from leads where id = new.lead_id;
    when 'lead_list_members' then
      select workspace_id into v from lead_lists where id = new.list_id;
      select workspace_id into other from leads where id = new.lead_id;
    when 'tasks' then select workspace_id into v from sender_accounts where id = new.sender_id;
    when 'drafts' then
      if new.enrollment_id is not null then select workspace_id into v from enrollments where id = new.enrollment_id;
      else select workspace_id into v from conversations where id = new.conversation_id; end if;
    when 'conversations' then
      select workspace_id into v from sender_accounts where id = new.sender_id;
      if new.lead_id is not null then select workspace_id into other from leads where id = new.lead_id; end if;
    when 'messages' then select workspace_id into v from conversations where id = new.conversation_id;
    when 'hubspot_sync' then select workspace_id into v from leads where id = new.lead_id;
    when 'meetings' then select workspace_id into v from leads where id = new.lead_id;
    when 'clay_runs' then select workspace_id into v from clay_subroutines where id = new.subroutine_id;
    when 'inbox_ignored_chats' then select workspace_id into v from sender_accounts where id = new.sender_id;
    when 'suppressions' then
      if new.lead_id is not null then select workspace_id into v from leads where id = new.lead_id; end if;
    when 'events' then
      if new.campaign_id is not null then select workspace_id into v from campaigns where id = new.campaign_id; end if;
      if v is null and new.lead_id is not null then select workspace_id into v from leads where id = new.lead_id; end if;
      if v is null and new.sender_id is not null then select workspace_id into v from sender_accounts where id = new.sender_id; end if;
    else null;
  end case;
  if other is not null and v is not null and other <> v then
    raise exception '% links rows from two workspaces', tg_table_name using errcode = '23514';
  end if;
  if v is not null then
    if new.workspace_id is not null and new.workspace_id <> v then
      raise exception '% belongs to another workspace than its parent', tg_table_name using errcode = '23514';
    end if;
    new.workspace_id := v;
  end if;
  if new.workspace_id is null and tg_table_name <> 'events' then
    raise exception '% needs a workspace', tg_table_name using errcode = '23502';
  end if;
  return new;
end $$;
revoke execute on function public.set_child_workspace() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['campaign_steps', 'enrollments', 'lead_list_members', 'tasks', 'drafts', 'conversations', 'messages',
                           'hubspot_sync', 'meetings', 'clay_runs', 'inbox_ignored_chats', 'suppressions', 'events'] loop
    execute format('create trigger aa_set_workspace before insert on public.%I for each row execute function public.set_child_workspace()', t);
  end loop;
end $$;

-- the workspace of a row never changes
create or replace function public.keep_workspace() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.workspace_id is distinct from old.workspace_id then
    raise exception 'a row cannot move to another workspace' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.keep_workspace() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['leads', 'companies', 'lead_lists', 'campaigns', 'sender_accounts', 'suppressions', 'integrations',
                           'clay_subroutines', 'api_keys', 'saved_prompts', 'connect_requests',
                           'campaign_steps', 'enrollments', 'lead_list_members', 'tasks', 'drafts', 'conversations', 'messages',
                           'hubspot_sync', 'meetings', 'clay_runs', 'inbox_ignored_chats', 'events'] loop
    execute format('create trigger aa_keep_workspace before update of workspace_id on public.%I for each row execute function public.keep_workspace()', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ uniqueness per workspace
alter table public.leads drop constraint leads_linkedin_url_key;
alter table public.leads add constraint leads_workspace_linkedin_url_key unique (workspace_id, linkedin_url);
drop index public.leads_email_key;
create unique index leads_email_key on public.leads (workspace_id, lower(email)) where email is not null;
drop index public.leads_linkedin_provider_id_key;
create unique index leads_linkedin_provider_id_key on public.leads (workspace_id, linkedin_provider_id) where linkedin_provider_id is not null;
alter table public.companies drop constraint companies_domain_key;
alter table public.companies add constraint companies_workspace_domain_key unique (workspace_id, domain);
drop index public.companies_name_nodomain;
create unique index companies_name_nodomain on public.companies (workspace_id, lower(name)) where domain is null;
alter table public.integrations drop constraint integrations_pkey;
alter table public.integrations add primary key (workspace_id, kind);
-- HubSpot's token is one per deployment: only one workspace may sync to it
create unique index integrations_one_hubspot on public.integrations (kind) where kind = 'hubspot' and enabled;

-- ------------------------------------------------------------------ policies
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['leads', 'companies', 'lead_lists', 'campaigns', 'sender_accounts', 'suppressions',
                           'campaign_steps', 'enrollments', 'lead_list_members', 'drafts', 'conversations', 'messages', 'meetings'] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t and policyname = 'members_all' loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('create policy workspace_all on public.%I for all to authenticated
      using (workspace_id = (select public.current_workspace_id())) with check (workspace_id = (select public.current_workspace_id()))', t);
  end loop;
  foreach t in array array['events', 'hubspot_sync', 'tasks', 'clay_runs', 'clay_subroutines', 'saved_prompts', 'integrations'] loop
    execute format('drop policy if exists members_read on public.%I', t);
    execute format('create policy workspace_read on public.%I for select to authenticated using (workspace_id = (select public.current_workspace_id()))', t);
  end loop;
end $$;

-- suppressions keep their extra rule: only admins lift opt-outs
drop policy protect_reasons on public.suppressions;
create policy protect_reasons on public.suppressions as restrictive for delete to authenticated
  using (reason not in ('unsubscribed', 'complained', 'not_interested', 'invalid_recipient', 'employee') or (select public.is_admin()));

drop policy admins_insert on public.integrations;
drop policy admins_update on public.integrations;
drop policy admins_delete on public.integrations;
create policy admins_insert on public.integrations for insert to authenticated
  with check ((select public.is_admin()) and workspace_id = (select public.current_workspace_id()));
create policy admins_update on public.integrations for update to authenticated
  using ((select public.is_admin()) and workspace_id = (select public.current_workspace_id()))
  with check ((select public.is_admin()) and workspace_id = (select public.current_workspace_id()));
create policy admins_delete on public.integrations for delete to authenticated
  using ((select public.is_admin()) and workspace_id = (select public.current_workspace_id()));

drop policy members_insert on public.saved_prompts;
drop policy author_or_admin_delete on public.saved_prompts;
create policy members_insert on public.saved_prompts for insert to authenticated
  with check (workspace_id = (select public.current_workspace_id()) and created_by = (select auth.uid()));
create policy author_or_admin_delete on public.saved_prompts for delete to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (created_by = (select auth.uid()) or (select public.is_admin())));

drop policy own_insert on public.api_keys;
drop policy own_or_admin_read on public.api_keys;
drop policy own_or_admin_revoke on public.api_keys;
create policy own_insert on public.api_keys for insert to authenticated
  with check (user_id = (select auth.uid()) and workspace_id = (select public.current_workspace_id()));
create policy own_or_admin_read on public.api_keys for select to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (user_id = (select auth.uid()) or (select public.is_admin())));
create policy own_or_admin_revoke on public.api_keys for update to authenticated
  using (workspace_id = (select public.current_workspace_id()) and (user_id = (select auth.uid()) or (select public.is_admin())))
  with check (workspace_id = (select public.current_workspace_id()) and (user_id = (select auth.uid()) or (select public.is_admin())));

drop policy own_requests on public.connect_requests;
create policy own_requests on public.connect_requests for all to authenticated
  using (user_id = (select auth.uid()) and workspace_id = (select public.current_workspace_id()))
  with check (user_id = (select auth.uid()) and workspace_id = (select public.current_workspace_id()));

-- people: everyone in your organization; admins manage them
drop policy members_read on public.users;
drop policy update_self_or_admin on public.users;
create policy org_read on public.users for select to authenticated using (organization_id = (select public.my_organization_id()));
create policy update_self_or_admin on public.users for update to authenticated
  using (id = (select auth.uid()) or ((select public.is_admin()) and organization_id = (select public.my_organization_id())))
  with check (id = (select auth.uid()) or ((select public.is_admin()) and organization_id = (select public.my_organization_id())));

drop policy admins_all on public.invites;
create policy admins_all on public.invites for all to authenticated
  using ((select public.is_admin()) and organization_id = (select public.my_organization_id()))
  with check ((select public.is_admin()) and organization_id = (select public.my_organization_id()));
alter table public.invites alter column organization_id set default public.my_organization_id();

alter table public.organizations enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
create policy own_read on public.organizations for select to authenticated using (id = (select public.my_organization_id()));
create policy admins_update on public.organizations for update to authenticated
  using ((select public.is_admin()) and id = (select public.my_organization_id()))
  with check ((select public.is_admin()) and id = (select public.my_organization_id()));
create policy open_read on public.workspaces for select to authenticated using ((select public.can_access_workspace(id)));
create policy admins_insert on public.workspaces for insert to authenticated
  with check ((select public.is_admin()) and organization_id = (select public.my_organization_id()));
create policy admins_update on public.workspaces for update to authenticated
  using ((select public.is_admin()) and organization_id = (select public.my_organization_id()))
  with check ((select public.is_admin()) and organization_id = (select public.my_organization_id()));
alter table public.workspaces alter column organization_id set default public.my_organization_id();
create policy org_read on public.workspace_members for select to authenticated
  using (exists (select 1 from workspaces w where w.id = workspace_id and w.organization_id = (select public.my_organization_id())));
create policy admins_write on public.workspace_members for insert to authenticated
  with check ((select public.is_admin()) and exists (
    select 1 from workspaces w join users u on u.organization_id = w.organization_id
    where w.id = workspace_id and u.id = user_id and w.organization_id = (select public.my_organization_id())));
create policy admins_delete on public.workspace_members for delete to authenticated
  using ((select public.is_admin()) and exists (select 1 from workspaces w where w.id = workspace_id and w.organization_id = (select public.my_organization_id())));
grant select, update on public.organizations to authenticated;
grant select, insert, update on public.workspaces to authenticated;
grant select, insert, delete on public.workspace_members to authenticated;

-- ------------------------------------------------------------------ people
-- Invite-only. The very first person creates the organization and its first workspace;
-- an invited person joins the inviting organization with the workspaces on the invite.
create or replace function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  inv invites%rowtype;
  first_user boolean;
  v_org uuid;
  v_ws uuid;
begin
  select not exists (select 1 from users) into first_user;
  select * into inv from invites where email = lower(new.email);
  if first_user then
    insert into organizations (name) values ('My organization') returning id into v_org;
    insert into workspaces (organization_id, name) values (v_org, 'Main') returning id into v_ws;
  elsif inv.email is not null and inv.organization_id is not null then
    v_org := inv.organization_id;
    select w.id into v_ws from workspaces w where w.organization_id = v_org and w.id = any (inv.workspace_ids) order by w.created_at limit 1;
  else
    return new;
  end if;
  insert into users (id, email, full_name, role, organization_id, last_workspace_id)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    case when first_user then 'admin'::user_role else inv.role end,
    v_org,
    v_ws
  );
  if not first_user then
    insert into workspace_members (workspace_id, user_id)
      select w.id, new.id from workspaces w where w.organization_id = v_org and w.id = any (inv.workspace_ids)
      on conflict do nothing;
    update invites set accepted_at = now() where email = lower(new.email);
  end if;
  return new;
end $$;

create or replace function public.guard_user_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then return new; end if;
  if new.organization_id is distinct from old.organization_id then
    raise exception 'people cannot move between organizations';
  end if;
  if (new.role is distinct from old.role or new.active is distinct from old.active) and not is_admin() then
    raise exception 'only admins can change role or active';
  end if;
  return new;
end $$;

-- ------------------------------------------------------------------ functions that read across tables
-- suppressions are per workspace; with no workspace known, every workspace's list counts (fails closed)
drop view public.lead_suppression_status;
drop function public.is_suppressed(uuid, text, text, text);
create or replace function public.is_suppressed(p_lead_id uuid, p_email text, p_linkedin_url text, p_domain text, p_workspace uuid default null)
returns boolean language sql stable set search_path = public as $$
  select exists (
    select 1 from suppressions s
    where (s.expires_at is null or s.expires_at > now())
      and (coalesce(p_workspace, current_workspace_id()) is null or s.workspace_id = coalesce(p_workspace, current_workspace_id()))
      and (
        (p_lead_id is not null and s.lead_id = p_lead_id)
        or (p_email is not null and lower(s.email) = lower(p_email))
        or (p_linkedin_url is not null and s.linkedin_url = p_linkedin_url)
        or (p_domain is not null and lower(s.domain) = lower(p_domain))
        or (p_email is not null and lower(s.domain) = lower(split_part(p_email, '@', 2)))
      )
  );
$$;
grant execute on function public.is_suppressed(uuid, text, text, text, uuid) to authenticated, service_role;
create view public.lead_suppression_status with (security_invoker = true) as
  select l.id as lead_id, is_suppressed(l.id, l.email, l.linkedin_url, c.domain, l.workspace_id) as suppressed
  from leads l left join companies c on c.id = l.company_id;
grant select on public.lead_suppression_status to authenticated, service_role;

create or replace function public.lead_is_suppressed(p_lead uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_suppressed(l.id, l.email, l.linkedin_url, c.domain, l.workspace_id)
                   from leads l left join companies c on c.id = l.company_id where l.id = p_lead), false);
$$;

create or replace function public.on_suppression_added() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.expires_at is not null and new.expires_at <= now() then return new; end if;
  update enrollments e set status = 'stopped', stop_reason = 'suppressed'
  from leads l
  left join companies c on c.id = l.company_id
  where e.lead_id = l.id
    and l.workspace_id = new.workspace_id
    and e.status in ('active', 'waiting')
    and (
      (new.lead_id is not null and l.id = new.lead_id)
      or (new.email is not null and lower(l.email) = lower(new.email))
      or (new.linkedin_url is not null and l.linkedin_url = new.linkedin_url)
      or (new.domain is not null and (lower(c.domain) = lower(new.domain) or lower(split_part(l.email, '@', 2)) = lower(new.domain)))
    );
  return new;
end $$;

create or replace function public.enqueue_hubspot_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.lead_id is null or new.workspace_id is null then return new; end if;
  if new.type not in ('task.invite', 'task.message', 'task.email', 'reply.received', 'reply.sent', 'reply.labeled', 'meeting.booked') then
    return new;
  end if;
  if new.type = 'reply.labeled' and coalesce(new.payload->>'sentiment', '') <> 'interested' then return new; end if;
  if new.type = 'task.invite' and new.payload->>'skipped' is not null then return new; end if;
  if not exists (select 1 from integrations where kind = 'hubspot' and enabled and workspace_id = new.workspace_id) then return new; end if;
  insert into hubspot_sync (event_id, event_type, lead_id) values (new.id, new.type, new.lead_id)
    on conflict (event_id) do nothing;
  return new;
end $$;

drop function public.clay_save_subroutine(uuid, text, text, text, text, uuid);
create or replace function public.clay_save_subroutine(p_id uuid, p_name text, p_description text, p_url text, p_token text, p_user uuid, p_workspace uuid)
returns uuid language plpgsql security definer set search_path = public, vault as $$
declare v_secret uuid; v_id uuid;
begin
  if p_id is null then
    v_secret := vault.create_secret(jsonb_build_object('url', p_url, 'token', p_token)::text, 'clay_' || gen_random_uuid()::text, 'Clay subroutine webhook');
    insert into clay_subroutines (name, description, secret_id, created_by, workspace_id) values (p_name, p_description, v_secret, p_user, p_workspace) returning id into v_id;
    return v_id;
  end if;
  select secret_id into v_secret from clay_subroutines where id = p_id and workspace_id = p_workspace;
  if v_secret is null then raise exception 'subroutine not found'; end if;
  update clay_subroutines set name = p_name, description = p_description, updated_at = now() where id = p_id;
  if p_url is not null then
    perform vault.update_secret(v_secret, jsonb_build_object('url', p_url, 'token', p_token)::text);
  end if;
  return p_id;
end $$;
revoke execute on function public.clay_save_subroutine(uuid, text, text, text, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.clay_save_subroutine(uuid, text, text, text, text, uuid, uuid) to service_role;

-- import: a company with the same domain is the same company within this workspace
create or replace function public.import_leads(p_list_id uuid, p_rows jsonb, p_source text default 'csv')
returns jsonb language plpgsql set search_path = public as $$
declare
  r jsonb;
  v_company uuid;
  v_lead uuid;
  v_email text;
  v_li text;
  v_pid text;
  v_domain text;
  v_cname text;
  n_inserted int := 0;
  n_updated int := 0;
  n_suppressed int := 0;
  n_skipped int := 0;
begin
  if current_workspace_id() is null then
    raise exception 'no workspace';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a json array';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'import at most 1000 rows per call';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_email := nullif(lower(trim(r ->> 'email')), '');
    v_li := nullif(trim(r ->> 'linkedin_url'), '');
    v_pid := nullif(trim(r ->> 'linkedin_provider_id'), '');
    v_domain := nullif(lower(trim(r ->> 'company_domain')), '');
    v_cname := nullif(trim(r ->> 'company_name'), '');

    if v_email is null and v_li is null and v_pid is null then
      n_skipped := n_skipped + 1;
      continue;
    end if;

    begin
      v_company := null;
      if v_domain is not null then
        insert into companies (domain, name) values (v_domain, v_cname)
        on conflict (workspace_id, domain) do update set name = coalesce(companies.name, excluded.name)
        returning id into v_company;
      elsif v_cname is not null then
        select id into v_company from companies where domain is null and lower(name) = lower(v_cname);
        if v_company is null then
          insert into companies (name) values (v_cname) returning id into v_company;
        end if;
      end if;

      v_lead := null;
      if v_pid is not null then
        select id into v_lead from leads where linkedin_provider_id = v_pid;
      end if;
      if v_lead is null and v_li is not null then
        select id into v_lead from leads where linkedin_url = v_li;
      end if;
      if v_lead is null and v_email is not null then
        select id into v_lead from leads where lower(email) = v_email;
      end if;

      if v_lead is null then
        insert into leads (company_id, full_name, first_name, last_name, title, email, linkedin_url, linkedin_provider_id, location, properties, source)
        values (
          v_company,
          nullif(r ->> 'full_name', ''), nullif(r ->> 'first_name', ''), nullif(r ->> 'last_name', ''),
          nullif(r ->> 'title', ''), v_email, v_li, v_pid, nullif(r ->> 'location', ''),
          coalesce(r -> 'properties', '{}'::jsonb), p_source
        )
        returning id into v_lead;
        n_inserted := n_inserted + 1;
      else
        update leads l set
          company_id = coalesce(l.company_id, v_company),
          full_name = coalesce(l.full_name, nullif(r ->> 'full_name', '')),
          first_name = coalesce(l.first_name, nullif(r ->> 'first_name', '')),
          last_name = coalesce(l.last_name, nullif(r ->> 'last_name', '')),
          title = coalesce(l.title, nullif(r ->> 'title', '')),
          location = coalesce(l.location, nullif(r ->> 'location', '')),
          linkedin_url = coalesce(l.linkedin_url,
            case when v_li is not null and not exists (select 1 from leads o where o.linkedin_url = v_li) then v_li end),
          linkedin_provider_id = coalesce(l.linkedin_provider_id,
            case when v_pid is not null and not exists (select 1 from leads o where o.linkedin_provider_id = v_pid) then v_pid end),
          email = coalesce(l.email,
            case when v_email is not null and not exists (select 1 from leads o where lower(o.email) = v_email) then v_email end),
          properties = coalesce(r -> 'properties', '{}'::jsonb) || l.properties
        where l.id = v_lead;
        n_updated := n_updated + 1;
      end if;

      if p_list_id is not null then
        insert into lead_list_members (list_id, lead_id) values (p_list_id, v_lead) on conflict do nothing;
      end if;

      if is_suppressed(v_lead, v_email, v_li, v_domain) then
        n_suppressed := n_suppressed + 1;
      end if;
    exception when unique_violation then
      n_skipped := n_skipped + 1;
    end;
  end loop;

  return jsonb_build_object('inserted', n_inserted, 'updated', n_updated, 'suppressed', n_suppressed, 'skipped', n_skipped);
end $$;

-- switch the workspace this person works in (also what API calls without a key workspace use)
create or replace function public.switch_workspace(p_ws uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_access_workspace(p_ws) then raise exception 'workspace not found'; end if;
  update users set last_workspace_id = p_ws where id = auth.uid();
end $$;
revoke execute on function public.switch_workspace(uuid) from public, anon;
grant execute on function public.switch_workspace(uuid) to authenticated;
