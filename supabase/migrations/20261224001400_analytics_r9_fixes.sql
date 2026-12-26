-- R9 review fixes: pending invites aren't judged as ignored (settled_* columns count invites at
-- least a week old), an out-of-office that stopped a sequence isn't a reply, and a draft written
-- ahead of its step isn't "waiting for review" until it's due.
drop function if exists public.analytics_cohort(int, uuid);
create or replace function public.analytics_cohort(p_days int, p_campaign uuid default null)
returns table (kind text, key uuid, contacted bigint, invited bigint, accepted bigint, replied bigint, interested bigint, booked bigint, settled_invited bigint, settled_accepted bigint)
language sql stable security invoker set search_path = public as $$
  with since as (select now() - make_interval(days => greatest(p_days, 1)) as t),
  touch as (
    -- the first real contact per enrollment; a skipped invite (already connected, pending) isn't one
    select t.enrollment_id, min(t.done_at) as first_at, bool_or(t.action = 'invite') as invited,
      min(t.done_at) filter (where t.action = 'invite') as invited_at
    from tasks t
    where t.status = 'done' and t.enrollment_id is not null
      and t.action in ('invite', 'message', 'voice_note', 'inmail', 'email')
      and t.payload->'result'->>'skipped' is null
    group by t.enrollment_id
  ),
  c as (
    select e.campaign_id, coalesce(e.sender_id, e.email_sender_id) as sender, f.invited,
      -- an invite has had a fair chance to be accepted after a week
      (f.invited_at is not null and f.invited_at < now() - interval '7 days') as settled,
      e.connected_at is not null as connected,
      -- an out-of-office that stopped the sequence isn't a reply (as in analytics_campaigns)
      exists (
        select 1 from conversations cv join messages m on m.conversation_id = cv.id
        where cv.lead_id = e.lead_id and cv.campaign_id = e.campaign_id and m.direction = 'inbound'
          and m.sent_at >= e.created_at and m.sentiment is distinct from 'ooo'
      ) or (e.stop_reason = 'replied' and not exists (
        select 1 from conversations cv join messages m on m.conversation_id = cv.id
        where cv.lead_id = e.lead_id and m.direction = 'inbound' and m.sent_at >= e.created_at and m.sentiment = 'ooo'
      )) as replied,
      exists (select 1 from conversations cv where cv.lead_id = e.lead_id and cv.campaign_id = e.campaign_id and cv.sentiment = 'interested') as interested,
      exists (select 1 from meetings mt where mt.lead_id = e.lead_id and mt.campaign_id = e.campaign_id and mt.canceled_at is null) as booked
    from enrollments e
    join touch f on f.enrollment_id = e.id
    cross join since
    where f.first_at >= since.t and (p_campaign is null or e.campaign_id = p_campaign)
  )
  select
    case when grouping(c.campaign_id) = 0 then 'campaign' when grouping(c.sender) = 0 then 'sender' else 'total' end,
    case when grouping(c.campaign_id) = 0 then c.campaign_id when grouping(c.sender) = 0 then c.sender end,
    count(*),
    count(*) filter (where c.invited),
    count(*) filter (where c.invited and c.connected),
    count(*) filter (where c.replied),
    count(*) filter (where c.interested),
    count(*) filter (where c.booked),
    count(*) filter (where c.settled),
    count(*) filter (where c.settled and c.connected)
  from c
  group by grouping sets ((c.campaign_id), (c.sender), ())
$$;

create or replace function public.analytics_sender_health(p_days int)
returns table (sender_id uuid, done bigint, failed bigint, last_error text, waiting_review bigint, stale_review bigint)
language sql stable security invoker set search_path = public as $$
  with since as (select now() - make_interval(days => greatest(p_days, 1)) as t)
  select s.id,
    (select count(*) from tasks t, since where t.sender_id = s.id and t.status = 'done' and t.done_at >= since.t),
    (select count(*) from tasks t, since where t.sender_id = s.id and t.status = 'failed' and coalesce(t.done_at, t.run_at, t.created_at) >= since.t),
    (select t.error from tasks t, since where t.sender_id = s.id and t.status = 'failed' and coalesce(t.done_at, t.run_at, t.created_at) >= since.t
      order by coalesce(t.done_at, t.run_at, t.created_at) desc limit 1),
    (select count(*) from drafts d join enrollments e on e.id = d.enrollment_id
      where d.status = 'awaiting_review' and (e.sender_id = s.id or e.email_sender_id = s.id)),
    (select count(*) from drafts d join enrollments e on e.id = d.enrollment_id
      -- drafted ahead of time doesn't count until it's due
      where d.status = 'awaiting_review' and (e.sender_id = s.id or e.email_sender_id = s.id)
        and coalesce(greatest(d.due_at, d.created_at), d.created_at) < now() - interval '1 day')
  from sender_accounts s
  where s.status <> 'disconnected'
$$;

grant execute on function public.analytics_cohort(int, uuid) to authenticated;
grant execute on function public.analytics_sender_health(int) to authenticated;
revoke execute on function public.analytics_cohort(int, uuid) from public, anon;
revoke execute on function public.analytics_sender_health(int) from public, anon;
