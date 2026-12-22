/*
 * Booking webhook fixes (phase 5 review):
 * - a cancelled booking stays cancelled, even if its "created" webhook arrives again or late
 * - a cancellation that arrives before its booking is remembered, so the late booking stays cancelled
 * - a reschedule replaces the earlier booking without logging a second 'meeting.booked'
 *   (it logs 'meeting.rescheduled', which isn't sent to HubSpot)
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
  was_canceled boolean := false;
  rescheduled boolean := false;
begin
  select mt.id, mt.lead_id into m, l from meetings mt where mt.external_id = p_external_id;

  if p_canceled then
    if m is not null then
      update meetings set canceled_at = coalesce(canceled_at, now()) where id = m;
    else
      -- cancelled before we saw the booking: keep a cancelled row so the booking can't revive it
      select le.id, lower(le.email) into l, em from leads le
        where lower(le.email) = any (select lower(x) from unnest(p_emails) x)
        order by le.last_touched_at desc nulls last limit 1;
      if l is null then return; end if;
      insert into meetings (lead_id, source, external_id, invitee_email, starts_at, canceled_at)
        values (l, p_source, p_external_id, em, p_starts_at, now())
        on conflict (external_id) do update set canceled_at = coalesce(meetings.canceled_at, now())
        returning id into m;
    end if;
    if not exists (select 1 from meetings x where x.lead_id = l and x.canceled_at is null) then
      update conversations set booked_at = null where conversations.lead_id = l;
    end if;
    return query select m, l, false;
    return;
  end if;

  if m is null then
    select le.id, lower(le.email) into l, em from leads le
      where lower(le.email) = any (select lower(x) from unnest(p_emails) x)
      order by le.last_touched_at desc nulls last
      limit 1;
    if l is null then return; end if;
  end if;

  if p_replaces is not null then
    rescheduled := exists (select 1 from meetings x where x.external_id = p_replaces);
    update meetings set canceled_at = coalesce(canceled_at, now()) where external_id = p_replaces and canceled_at is null;
  end if;

  select e.campaign_id into camp from enrollments e where e.lead_id = l order by e.created_at desc limit 1;
  select c.id into conv from conversations c where c.lead_id = l order by c.last_message_at desc nulls last limit 1;

  insert into meetings (lead_id, campaign_id, conversation_id, source, external_id, invitee_email, starts_at)
  values (l, camp, conv, p_source, p_external_id, em, p_starts_at)
  on conflict (external_id) do update set starts_at = coalesce(excluded.starts_at, meetings.starts_at)
  returning id, (xmax = 0), canceled_at is not null into m, is_new, was_canceled;

  -- a booking we already know was cancelled: nothing to mark
  if was_canceled then
    return query select m, l, false;
    return;
  end if;

  update conversations set booked_at = coalesce(booked_at, now()) where conversations.lead_id = l;
  update enrollments set status = 'stopped', stop_reason = 'booked' where enrollments.lead_id = l and status in ('active', 'waiting');
  if is_new then
    insert into events (type, lead_id, campaign_id, payload)
      values (case when rescheduled then 'meeting.rescheduled' else 'meeting.booked' end, l, camp,
              jsonb_build_object('meeting_id', m, 'source', p_source, 'starts_at', p_starts_at, 'conversation_id', conv, 'replaces', p_replaces));
  end if;
  return query select m, l, is_new and not rescheduled;
end $$;
revoke execute on function public.record_booking(text, text, text[], timestamptz, boolean, text) from public, anon, authenticated;
grant execute on function public.record_booking(text, text, text[], timestamptz, boolean, text) to service_role;
