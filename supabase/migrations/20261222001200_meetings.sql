/*
 * Meetings (phase 5): booked by hand in the inbox, or by a Calendly / Cal.com webhook that
 * matches the attendee's email to a lead. Analytics counts leads with a meeting that isn't canceled.
 */
create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads (id) on delete cascade,
  campaign_id uuid references public.campaigns (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  source text not null check (source in ('manual', 'calendly', 'cal_com')),
  external_id text unique,
  invitee_email text,
  starts_at timestamptz,
  canceled_at timestamptz,
  created_by uuid references public.users (id),
  created_at timestamptz not null default now()
);
create index if not exists meetings_campaign on public.meetings (campaign_id) where canceled_at is null;
create index if not exists meetings_lead on public.meetings (lead_id);

alter table public.meetings enable row level security;
drop policy if exists members_all on public.meetings;
create policy members_all on public.meetings for all to authenticated using (is_member()) with check (is_member());

-- earlier manual tags
insert into public.meetings (lead_id, campaign_id, conversation_id, source, created_at)
select c.lead_id, c.campaign_id, c.id, 'manual', c.booked_at
from public.conversations c
where c.booked_at is not null and c.lead_id is not null
  and not exists (select 1 from public.meetings m where m.conversation_id = c.id);

/*
 * Records a booking from Calendly or Cal.com. Matches the first attendee email that belongs to a
 * lead; returns no row when none does. A new booking marks the lead's conversations booked, stops
 * their live sequence and logs 'meeting.booked'. A cancellation clears the tag if nothing else is booked.
 */
create or replace function public.record_booking(
  p_source text,
  p_external_id text,
  p_emails text[],
  p_starts_at timestamptz,
  p_canceled boolean,
  p_replaces text default null
)
returns table (meeting_id uuid, lead_id uuid, created boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  l uuid;
  em text;
  camp uuid;
  conv uuid;
  m uuid;
  is_new boolean := false;
begin
  if p_canceled then
    update meetings set canceled_at = coalesce(canceled_at, now()) where external_id = p_external_id returning id, meetings.lead_id into m, l;
    if l is null then return; end if;
    if not exists (select 1 from meetings x where x.lead_id = l and x.canceled_at is null) then
      update conversations set booked_at = null where conversations.lead_id = l;
    end if;
    return query select m, l, false;
    return;
  end if;

  -- the attendee that is one of our leads (most recently contacted first)
  select le.id, lower(le.email) into l, em from leads le
    where lower(le.email) = any (select lower(x) from unnest(p_emails) x)
    order by le.last_touched_at desc nulls last
    limit 1;
  if l is null then return; end if;

  if p_replaces is not null then
    update meetings set canceled_at = coalesce(canceled_at, now()) where external_id = p_replaces;
  end if;

  select e.campaign_id into camp from enrollments e where e.lead_id = l order by e.created_at desc limit 1;
  select c.id into conv from conversations c where c.lead_id = l order by c.last_message_at desc nulls last limit 1;

  insert into meetings (lead_id, campaign_id, conversation_id, source, external_id, invitee_email, starts_at)
  values (l, camp, conv, p_source, p_external_id, em, p_starts_at)
  on conflict (external_id) do update set starts_at = excluded.starts_at, canceled_at = null
  returning id, (xmax = 0) into m, is_new;

  update conversations set booked_at = coalesce(booked_at, now()) where conversations.lead_id = l;
  update enrollments set status = 'stopped', stop_reason = 'booked' where enrollments.lead_id = l and status in ('active', 'waiting');
  if is_new then
    insert into events (type, lead_id, campaign_id, payload)
      values ('meeting.booked', l, camp, jsonb_build_object('meeting_id', m, 'source', p_source, 'starts_at', p_starts_at, 'conversation_id', conv));
  end if;
  return query select m, l, is_new;
end $$;
revoke execute on function public.record_booking(text, text, text[], timestamptz, boolean, text) from public, anon, authenticated;
grant execute on function public.record_booking(text, text, text[], timestamptz, boolean, text) to service_role;
