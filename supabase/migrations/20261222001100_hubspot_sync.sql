/*
 * HubSpot activity sync (phase 5).
 * Activity events (sends, replies, interested labels, meetings) are copied into an outbox while
 * the HubSpot integration is enabled. A worker logs each one on the HubSpot contact, once.
 */
alter table public.leads add column if not exists hubspot_deal_id text;

create table if not exists public.hubspot_sync (
  id bigint generated always as identity primary key,
  event_id bigint not null unique references public.events (id) on delete cascade,
  event_type text not null,
  lead_id uuid references public.leads (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'done', 'skipped', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  leased_at timestamptz,
  error text,
  result jsonb,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists hubspot_sync_due on public.hubspot_sync (next_attempt_at) where status = 'pending';
create index if not exists hubspot_sync_lead on public.hubspot_sync (lead_id, created_at);

alter table public.hubspot_sync enable row level security;
drop policy if exists members_read on public.hubspot_sync;
create policy members_read on public.hubspot_sync for select to authenticated using (is_member());

create or replace function public.enqueue_hubspot_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.lead_id is null then return new; end if;
  if new.type not in ('task.invite', 'task.message', 'task.email', 'reply.received', 'reply.sent', 'reply.labeled', 'meeting.booked') then
    return new;
  end if;
  if new.type = 'reply.labeled' and coalesce(new.payload->>'sentiment', '') <> 'interested' then return new; end if;
  if new.type = 'task.invite' and new.payload->>'skipped' is not null then return new; end if;
  if not exists (select 1 from integrations where kind = 'hubspot' and enabled) then return new; end if;
  insert into hubspot_sync (event_id, event_type, lead_id) values (new.id, new.type, new.lead_id)
    on conflict (event_id) do nothing;
  return new;
end $$;
revoke execute on function public.enqueue_hubspot_sync() from public, anon, authenticated;

drop trigger if exists events_hubspot_sync on public.events;
create trigger events_hubspot_sync after insert on public.events
  for each row execute function public.enqueue_hubspot_sync();

/* Hands out due sync jobs with a 5-minute lease, oldest first, one lead's jobs in order. */
create or replace function public.claim_hubspot_jobs(p_limit int)
returns table (id bigint, event_id bigint, event_type text, lead_id uuid, attempts int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  with picked as (
    select j.id from hubspot_sync j
    where j.status = 'pending' and j.next_attempt_at <= now()
      and (j.leased_at is null or j.leased_at < now() - interval '5 minutes')
      -- keep each lead's activity in order: an older job for the same lead goes first
      and not exists (
        select 1 from hubspot_sync o
        where o.lead_id = j.lead_id and o.status = 'pending' and o.id < j.id
      )
    order by j.id
    limit p_limit
    for update skip locked
  )
  update hubspot_sync j set leased_at = now(), attempts = j.attempts + 1
  from picked where j.id = picked.id
  returning j.id, j.event_id, j.event_type, j.lead_id, j.attempts;
end $$;
revoke execute on function public.claim_hubspot_jobs(int) from public, anon, authenticated;
grant execute on function public.claim_hubspot_jobs(int) to service_role;
