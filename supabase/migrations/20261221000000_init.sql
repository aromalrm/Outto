-- Outto initial schema (spec v1.0, section 3)
-- Single workspace, small team: every active member sees and acts on everything.
-- Admins additionally manage users, invites and integrations.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- enums
create type user_role as enum ('admin', 'member');
create type channel as enum ('linkedin', 'email');
create type sender_provider as enum ('linkedin_classic', 'linkedin_sales_nav', 'linkedin_recruiter', 'gmail', 'outlook', 'imap');
create type sender_status as enum ('connecting', 'ok', 'needs_reauth', 'paused', 'disconnected');
create type campaign_status as enum ('draft', 'active', 'paused', 'archived');
create type enrollment_status as enum ('active', 'waiting', 'completed', 'stopped', 'failed');
create type draft_status as enum ('awaiting_review', 'approved', 'sending', 'sent', 'failed', 'discarded');
create type task_status as enum ('queued', 'claimed', 'done', 'failed', 'cancelled');
create type sentiment as enum ('interested', 'neutral', 'not_interested', 'ooo', 'opt_out');
create type suppression_reason as enum ('unsubscribed', 'complained', 'existing_customer', 'open_deal', 'not_interested', 'invalid_recipient', 'employee', 'competitor', 'recently_contacted', 'manual');

-- ---------------------------------------------------------------- helpers
create or replace function set_updated_at() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end $$;

-- ---------------------------------------------------------------- users & invites
create table invites (
  email text primary key check (email = lower(email)),
  role user_role not null default 'member',
  invited_by uuid,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);

create table users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text,
  role user_role not null default 'member',
  timezone text not null default 'UTC',
  title text,
  active boolean not null default true,
  onboarding_step int not null default 1,
  onboarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger users_updated before update on users for each row execute function set_updated_at();

create or replace function is_member() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from users where id = auth.uid() and active);
$$;

create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from users where id = auth.uid() and active and role = 'admin');
$$;

-- Invite-only: a profile is created only for invited emails, or for the very first user (who becomes admin).
create or replace function handle_new_auth_user() returns trigger language plpgsql security definer set search_path = public as $$
declare
  inv invites%rowtype;
  first_user boolean;
begin
  select not exists (select 1 from users) into first_user;
  select * into inv from invites where email = lower(new.email);
  if first_user or inv.email is not null then
    insert into users (id, email, full_name, role)
    values (
      new.id,
      lower(new.email),
      coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
      case when first_user then 'admin'::user_role else inv.role end
    );
    update invites set accepted_at = now() where email = lower(new.email);
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_auth_user();

-- ---------------------------------------------------------------- senders
create table sender_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references users (id),
  channel channel not null,
  provider sender_provider,
  unipile_account_id text unique,
  display_name text,
  handle text, -- linkedin public id or email address
  status sender_status not null default 'connecting',
  status_detail text,
  -- per-action caps, e.g. {"invite":{"daily":20,"weekly":100},"message":{"daily":50},"profile_view":{"daily":80},"email":{"daily":40}}
  limits jsonb not null default '{}'::jsonb,
  warmup_started_at timestamptz,
  timezone text not null default 'UTC',
  sending_window jsonb not null default '{"days":[1,2,3,4,5],"start":"09:00","end":"17:30"}'::jsonb,
  min_gap_seconds int not null default 45,
  max_gap_seconds int not null default 180,
  signature text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger sender_accounts_updated before update on sender_accounts for each row execute function set_updated_at();

-- Pending hosted-auth links, so the Unipile callback can be matched to a user.
create table connect_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  channel channel not null,
  status text not null default 'pending', -- pending | connected | failed
  unipile_account_id text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- ---------------------------------------------------------------- leads
create table companies (
  id uuid primary key default gen_random_uuid(),
  domain text unique,
  name text,
  linkedin_url text,
  size text,
  industry text,
  funding text,
  enrichment jsonb not null default '{}'::jsonb,
  hubspot_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger companies_updated before update on companies for each row execute function set_updated_at();

create table leads (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies (id) on delete set null,
  full_name text,
  first_name text,
  last_name text,
  title text,
  linkedin_url text unique,
  linkedin_provider_id text,
  email text,
  email_status text, -- verified | guessed | invalid | unknown
  location text,
  timezone text,
  profile jsonb not null default '{}'::jsonb,
  recent_posts jsonb not null default '[]'::jsonb,
  properties jsonb not null default '{}'::jsonb,
  source text, -- search | csv | apollo | clay | manual
  hubspot_id text,
  owner_user_id uuid references users (id),
  last_touched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index leads_email_key on leads (lower(email)) where email is not null;
create index leads_company_idx on leads (company_id);
create trigger leads_updated before update on leads for each row execute function set_updated_at();

create table lead_lists (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  source jsonb, -- e.g. {"type":"sales_nav","url":"..."}
  created_by uuid references users (id),
  created_at timestamptz not null default now()
);

create table lead_list_members (
  list_id uuid not null references lead_lists (id) on delete cascade,
  lead_id uuid not null references leads (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (list_id, lead_id)
);

-- ---------------------------------------------------------------- campaigns
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_user_id uuid references users (id),
  status campaign_status not null default 'draft',
  -- {"offer":"","icp":"","value_prop":"","angle":"","cta":"","tone":""}
  brief jsonb not null default '{}'::jsonb,
  sender_ids uuid[] not null default '{}',
  sending_window jsonb,
  settings jsonb not null default '{"stop_on_reply":true,"draft_ahead_hours":24}'::jsonb,
  launched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger campaigns_updated before update on campaigns for each row execute function set_updated_at();

create table campaign_steps (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns (id) on delete cascade,
  position int not null,
  -- view_profile | invite | wait_connected | message | email | wait | branch
  type text not null,
  channel channel,
  -- template/ai prompt, wait days, branch rule, timeout
  config jsonb not null default '{}'::jsonb,
  unique (campaign_id, position)
);

create table enrollments (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns (id) on delete cascade,
  lead_id uuid not null references leads (id) on delete cascade,
  sender_id uuid references sender_accounts (id),
  current_step int not null default 0,
  status enrollment_status not null default 'active',
  next_run_at timestamptz,
  stop_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, lead_id)
);
-- A lead can be live in only one campaign at a time.
create unique index enrollments_one_live on enrollments (lead_id) where status in ('active', 'waiting');
create index enrollments_due on enrollments (next_run_at) where status in ('active', 'waiting');
create trigger enrollments_updated before update on enrollments for each row execute function set_updated_at();

-- ---------------------------------------------------------------- inbox
create table conversations (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references sender_accounts (id) on delete cascade,
  lead_id uuid references leads (id) on delete set null,
  campaign_id uuid references campaigns (id) on delete set null,
  channel channel not null,
  unipile_chat_id text unique, -- LinkedIn chat id or email thread id
  subject text,
  last_message_at timestamptz,
  needs_reply boolean not null default false,
  sentiment sentiment,
  booked_at timestamptz,
  created_at timestamptz not null default now()
);
create index conversations_inbox on conversations (needs_reply, last_message_at desc);

create table messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations (id) on delete cascade,
  unipile_message_id text unique,
  direction text not null check (direction in ('inbound', 'outbound')),
  body text,
  sent_at timestamptz not null default now(),
  sentiment sentiment,
  raw jsonb
);

-- ---------------------------------------------------------------- drafts & tasks
create table drafts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('step', 'reply')),
  enrollment_id uuid references enrollments (id) on delete cascade,
  step_id uuid references campaign_steps (id) on delete cascade,
  conversation_id uuid references conversations (id) on delete cascade,
  subject text,
  body text not null,
  model text,
  ai_context_snapshot jsonb,
  status draft_status not null default 'awaiting_review',
  reviewed_by uuid references users (id),
  reviewed_at timestamptz,
  due_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index drafts_queue on drafts (status, due_at);
create trigger drafts_updated before update on drafts for each row execute function set_updated_at();

create table tasks (
  id uuid primary key default gen_random_uuid(),
  enrollment_id uuid references enrollments (id) on delete cascade,
  draft_id uuid references drafts (id) on delete set null,
  sender_id uuid not null references sender_accounts (id) on delete cascade,
  action text not null, -- invite | message | email | view_profile | reply
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text not null unique,
  run_at timestamptz not null,
  attempts int not null default 0,
  status task_status not null default 'queued',
  error text,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index tasks_due on tasks (sender_id, run_at) where status = 'queued';

-- ---------------------------------------------------------------- suppressions, events, integrations
create table suppressions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references leads (id) on delete cascade,
  email text,
  domain text,
  linkedin_url text,
  reason suppression_reason not null,
  source text, -- hubspot | reply | manual | import
  note text,
  expires_at timestamptz,
  created_by uuid references users (id),
  created_at timestamptz not null default now(),
  check (lead_id is not null or email is not null or domain is not null or linkedin_url is not null)
);
create index suppressions_email on suppressions (lower(email));
create index suppressions_domain on suppressions (lower(domain));

create table events (
  id bigint generated always as identity primary key,
  type text not null,
  lead_id uuid,
  campaign_id uuid,
  sender_id uuid,
  user_id uuid,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index events_campaign on events (campaign_id, created_at desc);
create index events_lead on events (lead_id, created_at desc);

create table integrations (
  kind text primary key check (kind in ('hubspot', 'slack', 'apollo', 'clay', 'calendly', 'cal_com')),
  enabled boolean not null default false,
  settings jsonb not null default '{}'::jsonb, -- non-secret config only; secrets live in env / vault
  updated_by uuid references users (id),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- RLS
do $$
declare t text;
begin
  foreach t in array array[
    'users','invites','sender_accounts','connect_requests','companies','leads','lead_lists','lead_list_members',
    'campaigns','campaign_steps','enrollments','conversations','messages','drafts','tasks','suppressions',
    'events','integrations'
  ] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Team-wide read/write for active members.
do $$
declare t text;
begin
  foreach t in array array[
    'sender_accounts','companies','leads','lead_lists','lead_list_members','campaigns','campaign_steps',
    'enrollments','conversations','messages','drafts','suppressions'
  ] loop
    execute format('create policy members_all on %I for all to authenticated using (is_member()) with check (is_member())', t);
  end loop;
end $$;

-- Read-only for members; writes happen server-side with the service role.
create policy members_read on tasks for select to authenticated using (is_member());
create policy members_read on events for select to authenticated using (is_member());
create policy members_read on integrations for select to authenticated using (is_member());
create policy admins_write on integrations for all to authenticated using (is_admin()) with check (is_admin());

create policy members_read on users for select to authenticated using (is_member());
create policy self_update on users for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy admins_manage on users for update to authenticated using (is_admin()) with check (is_admin());

create policy admins_all on invites for all to authenticated using (is_admin()) with check (is_admin());

create policy own_requests on connect_requests for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Members may not promote themselves: role/active changes are admin-only.
create or replace function guard_user_update() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.role is distinct from old.role or new.active is distinct from old.active)
     and not is_admin() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'only admins can change role or active';
  end if;
  return new;
end $$;
create trigger users_guard before update on users for each row execute function guard_user_update();
