/*
 * Analytics (phase 5). Read-only functions that run with the caller's rights (RLS applies).
 * - analytics_campaigns: per-campaign funnel, all time
 * - analytics_steps: drop-off per step of one campaign
 * - analytics_sender_usage: done actions per sender, today (sender's time zone) and over N days
 * - analytics_activity: team totals over N days
 */
create index if not exists tasks_enrollment_done on public.tasks (enrollment_id) where status = 'done';
create index if not exists messages_inbound_conv on public.messages (conversation_id, sent_at) where direction = 'inbound';
create index if not exists conversations_lead_campaign on public.conversations (lead_id, campaign_id);

create or replace function public.analytics_campaigns()
returns table (
  campaign_id uuid, name text, status text, created_at timestamptz,
  enrolled bigint, contacted bigint, invites bigint, accepted bigint, messages bigint, emails bigint,
  replied bigint, interested bigint, meetings bigint
)
language sql stable security invoker set search_path = public as $$
  with sent as (
    select t.enrollment_id, t.action,
           (t.action = 'invite' and t.payload->'result'->>'skipped' is null) as real_invite
    from tasks t
    where t.status = 'done' and t.action in ('invite', 'message', 'email') and t.enrollment_id is not null
  ),
  per_enrollment as (
    select e.id, e.campaign_id,
      exists (select 1 from sent s where s.enrollment_id = e.id and (s.action <> 'invite' or s.real_invite)) as contacted,
      exists (select 1 from sent s where s.enrollment_id = e.id and s.real_invite) as invited,
      e.connected_at is not null as connected,
      (e.stop_reason = 'replied' or exists (
        select 1 from conversations cv join messages m on m.conversation_id = cv.id
        where cv.lead_id = e.lead_id and cv.campaign_id = e.campaign_id and m.direction = 'inbound' and m.sent_at >= e.created_at
      )) as replied,
      exists (select 1 from conversations cv where cv.lead_id = e.lead_id and cv.campaign_id = e.campaign_id and cv.sentiment = 'interested') as interested,
      exists (select 1 from meetings mt where mt.lead_id = e.lead_id and mt.campaign_id = e.campaign_id and mt.canceled_at is null) as booked
    from enrollments e
  )
  select c.id, c.name, c.status::text, c.created_at,
    count(p.id),
    count(p.id) filter (where p.contacted),
    count(p.id) filter (where p.invited),
    count(p.id) filter (where p.invited and p.connected),
    (select count(*) from sent s join enrollments e2 on e2.id = s.enrollment_id where e2.campaign_id = c.id and s.action = 'message'),
    (select count(*) from sent s join enrollments e2 on e2.id = s.enrollment_id where e2.campaign_id = c.id and s.action = 'email'),
    count(p.id) filter (where p.replied),
    count(p.id) filter (where p.interested),
    count(p.id) filter (where p.booked)
  from campaigns c
  left join per_enrollment p on p.campaign_id = c.id
  group by c.id
  order by (c.status = 'active') desc, c.created_at desc
$$;

create or replace function public.analytics_steps(p_campaign uuid)
returns table (
  step_index int, step_id uuid, type text, channel text,
  reached bigint, done bigint, here bigint, replied_here bigint, dropped_here bigint
)
language sql stable security invoker set search_path = public as $$
  with steps as (
    select s.id, s.type, s.channel::text as channel, (row_number() over (order by s.position) - 1)::int as idx
    from campaign_steps s where s.campaign_id = p_campaign
  ),
  e as (select id, current_step, status::text as status, stop_reason from enrollments where campaign_id = p_campaign)
  select st.idx, st.id, st.type, st.channel,
    (select count(*) from e where e.current_step >= st.idx or e.status = 'completed'),
    case when st.type in ('view_profile', 'invite', 'message', 'email') then
      (select count(*) from tasks t join e on e.id = t.enrollment_id
       where t.status = 'done' and t.payload->>'step_id' = st.id::text and t.payload->'result'->>'skipped' is null)
    end,
    (select count(*) from e where e.current_step = st.idx and e.status in ('active', 'waiting')),
    (select count(*) from e where e.current_step = st.idx and e.status = 'stopped' and e.stop_reason in ('replied', 'booked')),
    (select count(*) from e where e.current_step = st.idx and (e.status = 'failed' or (e.status = 'stopped' and coalesce(e.stop_reason, '') not in ('replied', 'booked'))))
  from steps st
  order by st.idx
$$;

create or replace function public.analytics_sender_usage(p_days int)
returns table (sender_id uuid, action text, today bigint, period bigint, accepted bigint)
language sql stable security invoker set search_path = public as $$
  select t.sender_id, t.action,
    count(*) filter (where t.done_at >= (date_trunc('day', now() at time zone sa.timezone) at time zone sa.timezone)),
    count(*),
    case when t.action = 'invite' then
      count(*) filter (where exists (select 1 from enrollments e where e.id = t.enrollment_id and e.connected_at is not null))
    end
  from tasks t
  join sender_accounts sa on sa.id = t.sender_id
  where t.status = 'done' and t.done_at >= now() - make_interval(days => greatest(p_days, 1))
    and not (t.action = 'invite' and t.payload->'result'->>'skipped' is not null)
  group by t.sender_id, t.action
$$;

create or replace function public.analytics_activity(p_days int)
returns table (metric text, n bigint)
language sql stable security invoker set search_path = public as $$
  with since as (select now() - make_interval(days => greatest(p_days, 1)) as t)
  select 'sent', count(*) from tasks, since
    where status = 'done' and action in ('invite', 'message', 'email') and done_at >= since.t
      and not (action = 'invite' and payload->'result'->>'skipped' is not null)
  union all
  select 'replies', count(*) from events, since
    where type = 'reply.received' and created_at >= since.t
  union all
  select 'interested', count(distinct lead_id) from events, since
    where type = 'reply.labeled' and payload->>'sentiment' = 'interested' and created_at >= since.t
  union all
  select 'meetings', count(distinct lead_id) from meetings, since
    where canceled_at is null and created_at >= since.t
$$;

grant execute on function public.analytics_campaigns() to authenticated;
grant execute on function public.analytics_steps(uuid) to authenticated;
grant execute on function public.analytics_sender_usage(int) to authenticated;
grant execute on function public.analytics_activity(int) to authenticated;
revoke execute on function public.analytics_campaigns() from public, anon;
revoke execute on function public.analytics_steps(uuid) from public, anon;
revoke execute on function public.analytics_sender_usage(int) from public, anon;
revoke execute on function public.analytics_activity(int) from public, anon;
