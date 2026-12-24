-- R7a: outgoing webhooks. A workspace points endpoints at its own URLs (Zapier, Make, n8n, a CRM)
-- and picks events; Outto signs and delivers each one, retrying at 1 min, 10 min, 1 h and 6 h.

/* Public event names, from Outto's internal event types. Null: not offered as a webhook. */
create or replace function public.webhook_event_name(p_type text) returns text
language sql immutable as $$
  select case p_type
    when 'task.invite' then 'invite.sent'
    when 'connection.accepted' then 'invite.accepted'
    when 'task.message' then 'message.sent'
    when 'task.email' then 'email.sent'
    when 'task.voice_note' then 'voice_note.sent'
    when 'task.inmail' then 'inmail.sent'
    when 'task.view_profile' then 'profile.visited'
    when 'task.like_post' then 'post.liked'
    when 'task.comment_post' then 'comment.posted'
    when 'reply.received' then 'reply.received'
    when 'reply.labeled' then 'reply.labeled'
    when 'meeting.booked' then 'meeting.booked'
    when 'meeting.rescheduled' then 'meeting.booked'
    when 'lead.tagged' then 'lead.tagged'
    when 'leads.imported' then 'leads.imported'
    else null end;
$$;

create table public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade default public.current_workspace_id(),
  url text not null check (url ~ '^https://' and char_length(url) <= 2000),
  description text check (char_length(description) <= 200),
  events text[] not null check (cardinality(events) between 1 and 50),
  -- draft until a test ping succeeds; paused by a person or after repeated failures
  status text not null default 'draft' check (status in ('draft', 'active', 'paused')),
  status_detail text,
  secret text not null,
  failures int not null default 0,
  last_success_at timestamptz,
  created_by uuid references public.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index webhook_endpoints_ws_idx on public.webhook_endpoints (workspace_id);

create table public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  endpoint_id uuid not null references public.webhook_endpoints (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  event_id bigint references public.events (id) on delete set null,
  event_type text not null,
  -- built on the first attempt, then sent unchanged on every retry
  payload jsonb,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_status int,
  last_error text,
  response text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  unique (endpoint_id, event_id)
);
create index webhook_deliveries_due_idx on public.webhook_deliveries (next_attempt_at) where status = 'pending';
create index webhook_deliveries_endpoint_idx on public.webhook_deliveries (endpoint_id, created_at desc);

alter table public.webhook_endpoints enable row level security;
alter table public.webhook_deliveries enable row level security;
create policy workspace_read on public.webhook_endpoints for select to authenticated
  using (workspace_id = (select public.current_workspace_id()));
create policy workspace_read on public.webhook_deliveries for select to authenticated
  using (workspace_id = (select public.current_workspace_id()));
-- people read endpoints without the signing secret; the server shows it through an action
revoke all on public.webhook_endpoints from anon, authenticated;
grant select (id, workspace_id, url, description, events, status, status_detail, failures, last_success_at, created_by, created_at) on public.webhook_endpoints to authenticated;
-- changes go through Outto's server (admins only, URL checked, enabled only by a passing test)
revoke all on public.webhook_deliveries from anon, authenticated;
grant select on public.webhook_deliveries to authenticated;
grant all on public.webhook_endpoints, public.webhook_deliveries to service_role;

create trigger aa_keep_workspace before update of workspace_id on public.webhook_endpoints
  for each row execute function public.keep_workspace();

-- an edited endpoint is tested again before it gets events
create or replace function public.webhook_endpoint_edited() returns trigger
language plpgsql as $$
begin
  if new.url is distinct from old.url and new.status = 'active' then
    new.status := 'draft';
    new.status_detail := 'URL changed: send a test to enable it again.';
  end if;
  return new;
end $$;
create trigger webhook_endpoint_edited before update on public.webhook_endpoints
  for each row execute function public.webhook_endpoint_edited();

/* Queues a delivery to each active endpoint in the event's workspace that wants it. */
create or replace function public.enqueue_webhooks() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text := public.webhook_event_name(new.type);
begin
  if v_name is null or new.workspace_id is null then return null; end if;
  insert into webhook_deliveries (endpoint_id, workspace_id, event_id, event_type)
  select e.id, e.workspace_id, new.id, v_name
  from webhook_endpoints e
  where e.workspace_id = new.workspace_id and e.status = 'active' and v_name = any (e.events)
  on conflict do nothing;
  return null;
end $$;
create trigger enqueue_webhooks after insert on public.events
  for each row execute function public.enqueue_webhooks();

/* Hands out due deliveries to one worker at a time; each is held for 2 minutes while it's sent. */
create or replace function public.claim_webhook_deliveries(p_limit int default 25) returns setof public.webhook_deliveries
language sql security definer set search_path = public as $$
  update webhook_deliveries d set next_attempt_at = now() + interval '2 minutes'
  where d.id in (
    select id from webhook_deliveries
    where status = 'pending' and next_attempt_at <= now()
    order by next_attempt_at
    limit p_limit
    for update skip locked
  )
  returning d.*;
$$;
revoke all on function public.claim_webhook_deliveries(int) from public, anon, authenticated;
grant execute on function public.claim_webhook_deliveries(int) to service_role;
