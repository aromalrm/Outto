/*
 * Analytics review fixes.
 * - Out-of-office auto-replies don't count as replies (opt-outs still do: a person answered).
 * - For steps that do something (view profile, invite, message, email), "reached" counts the
 *   enrollments that got a task for that exact step, so branches that skip it and steps added
 *   or moved after launch are counted right. Wait and branch steps keep the position estimate.
 */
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
      exists (
        select 1 from conversations cv join messages m on m.conversation_id = cv.id
        where cv.lead_id = e.lead_id and cv.campaign_id = e.campaign_id and m.direction = 'inbound' and m.sent_at >= e.created_at
          and m.sentiment is distinct from 'ooo'
      ) or (e.stop_reason = 'replied' and not exists (
        select 1 from conversations cv join messages m on m.conversation_id = cv.id
        where cv.lead_id = e.lead_id and m.direction = 'inbound' and m.sent_at >= e.created_at and m.sentiment = 'ooo'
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
  e as (select id, current_step, status::text as status, stop_reason from enrollments where campaign_id = p_campaign),
  step_tasks as (
    select t.payload->>'step_id' as step_id, t.enrollment_id, t.status
    from tasks t join e on e.id = t.enrollment_id
    where t.payload ? 'step_id' and t.status <> 'cancelled'
  )
  select st.idx, st.id, st.type, st.channel,
    case when st.type in ('view_profile', 'invite', 'message', 'email') then
      (select count(distinct x.id) from (
         select enrollment_id as id from step_tasks where step_id = st.id::text
         union select id from e where e.current_step = st.idx and e.status in ('active', 'waiting')
       ) x)
    else (select count(*) from e where e.current_step >= st.idx or e.status = 'completed') end,
    case when st.type in ('view_profile', 'invite', 'message', 'email') then
      (select count(*) from tasks t join e on e.id = t.enrollment_id
       where t.status = 'done' and t.payload->>'step_id' = st.id::text and t.payload->'result'->>'skipped' is null)
    end,
    (select count(*) from e where e.current_step = st.idx and e.status in ('active', 'waiting')),
    (select count(*) from e where e.current_step = st.idx and e.status = 'stopped' and e.stop_reason in ('replied', 'booked')),
    (select count(*) from e where e.current_step = st.idx and (e.status = 'failed' or (e.status = 'stopped' and coalesce(e.stop_reason, '') not in ('replied', 'booked', 'manual_message'))))
  from steps st
  order by st.idx
$$;

create or replace function public.analytics_activity(p_days int)
returns table (metric text, n bigint)
language sql stable security invoker set search_path = public as $$
  with since as (select now() - make_interval(days => greatest(p_days, 1)) as t)
  select 'sent', count(*) from tasks, since
    where status = 'done' and action in ('invite', 'message', 'email') and done_at >= since.t
      and not (action = 'invite' and payload->'result'->>'skipped' is not null)
  union all
  select 'replies', count(*) from events ev
    cross join since
    left join messages m on m.id = (ev.payload->>'message_id')::uuid
    where ev.type = 'reply.received' and ev.created_at >= since.t and m.sentiment is distinct from 'ooo'
  union all
  select 'interested', count(distinct lead_id) from events, since
    where type = 'reply.labeled' and payload->>'sentiment' = 'interested' and created_at >= since.t
  union all
  select 'meetings', count(distinct lead_id) from meetings, since
    where canceled_at is null and created_at >= since.t
$$;
