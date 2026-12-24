-- R3: voice notes the sender records themselves (no generated voices).
-- A voice-note step makes a draft in Approvals; the sender records it for that lead, the
-- recording is kept in a private bucket and sent from their LinkedIn account once approved.
alter table public.drafts add column if not exists audio_path text;
alter table public.drafts add column if not exists audio_type text;
alter table public.drafts add column if not exists audio_seconds int;
alter table public.drafts add column if not exists audio_recorded_by uuid references public.users (id) on delete set null;

-- private: only the server reads and writes recordings (service role); the browser plays
-- them through short-lived signed links
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voice-notes', 'voice-notes', false, 4194304,
        array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-m4a', 'audio/aac'])
on conflict (id) do nothing;

-- Voice notes count like messages: they need LinkedIn, are Outto's own sends, and show in analytics.
create or replace function public.enroll_leads(p_campaign uuid, p_lead_ids uuid[])
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  c record;
  needs_li boolean;
  needs_em boolean;
  seats jsonb;
  n_seats int;
  lead record;
  seat jsonb;
  v_live boolean;
  prior record;
  v_has_prior boolean;
  n_enrolled int := 0;
  n_suppressed int := 0;
  n_already int := 0;
  n_elsewhere int := 0;
  n_unreachable int := 0;
begin
  select id, status, sender_ids into c from campaigns where id = p_campaign for update;
  if c.id is null then raise exception 'campaign not found'; end if;
  if c.status = 'archived' then raise exception 'campaign is archived'; end if;
  if coalesce(array_length(p_lead_ids, 1), 0) > 5000 then raise exception 'enroll at most 5000 leads at a time'; end if;

  select bool_or(type in ('view_profile', 'like_post', 'comment_post', 'invite', 'wait_connected', 'message', 'voice_note', 'inmail')), bool_or(type = 'email')
    into needs_li, needs_em from campaign_steps where campaign_id = p_campaign;
  needs_li := coalesce(needs_li, false);
  needs_em := coalesce(needs_em, false);
  if not needs_li and not needs_em then raise exception 'add steps to the sequence first'; end if;

  -- one seat per teammate with every channel the sequence needs
  select coalesce(jsonb_agg(jsonb_build_object('li', li, 'em', em) order by owner_user_id), '[]'::jsonb) into seats
  from (
    select owner_user_id,
      (array_agg(id order by created_at) filter (where channel = 'linkedin'))[1] as li,
      (array_agg(id order by created_at) filter (where channel = 'email'))[1] as em
    from sender_accounts
    where id = any (c.sender_ids) and status <> 'disconnected'
    group by owner_user_id
  ) s
  where (not needs_li or li is not null) and (not needs_em or em is not null);
  n_seats := jsonb_array_length(seats);
  if n_seats = 0 then raise exception 'no teammate on this campaign has the accounts the sequence needs'; end if;

  for lead in
    select l.id, l.email, l.linkedin_url, l.linkedin_provider_id, co.domain
    from leads l left join companies co on co.id = l.company_id
    where l.id = any (p_lead_ids)
  loop
    if exists (select 1 from enrollments e where e.campaign_id = p_campaign and e.lead_id = lead.id) then
      n_already := n_already + 1; continue;
    end if;
    if exists (select 1 from enrollments e where e.lead_id = lead.id and e.status in ('active', 'waiting')) then
      n_elsewhere := n_elsewhere + 1; continue;
    end if;
    if is_suppressed(lead.id, lead.email, lead.linkedin_url, lead.domain) then
      n_suppressed := n_suppressed + 1; continue;
    end if;
    v_live := (lead.linkedin_url is not null or lead.linkedin_provider_id is not null);
    if (needs_li and not needs_em and not v_live)
       or (needs_em and not needs_li and lead.email is null)
       or (lead.email is null and not v_live) then
      n_unreachable := n_unreachable + 1; continue;
    end if;

    -- the teammate who already reached this lead keeps them (same LinkedIn account or mailbox),
    -- so two people never pitch the same person; otherwise the seat with the fewest leads here
    select e.sender_id, e.email_sender_id into prior
    from enrollments e
    where e.lead_id = lead.id and (e.sender_id is not null or e.email_sender_id is not null)
    order by e.created_at desc
    limit 1;
    v_has_prior := found;

    seat := null;
    if v_has_prior then
      select s.value into seat
      from jsonb_array_elements(seats) s
      where (prior.sender_id is not null and (s.value ->> 'li')::uuid = prior.sender_id)
         or (prior.email_sender_id is not null and (s.value ->> 'em')::uuid = prior.email_sender_id)
      limit 1;
    end if;

    if seat is null then
    select s.value into seat
    from jsonb_array_elements(seats) s
    left join lateral (
      select count(*) n from enrollments e
      where e.campaign_id = p_campaign
        and e.sender_id is not distinct from (s.value ->> 'li')::uuid
        and e.email_sender_id is not distinct from (s.value ->> 'em')::uuid
    ) k on true
    order by k.n, s.value ->> 'li', s.value ->> 'em'
    limit 1;
    end if;

    insert into enrollments (campaign_id, lead_id, sender_id, email_sender_id, status, current_step, step_entered_at, next_run_at)
    values (p_campaign, lead.id, (seat ->> 'li')::uuid, (seat ->> 'em')::uuid, 'active', 0, now(),
            case when c.status = 'active' then now() end);
    n_enrolled := n_enrolled + 1;
  end loop;

  return jsonb_build_object('enrolled', n_enrolled, 'suppressed', n_suppressed, 'already', n_already,
                            'elsewhere', n_elsewhere, 'unreachable', n_unreachable);
end $$;

revoke execute on function public.enroll_leads(uuid, uuid[]) from public, anon;
grant execute on function public.enroll_leads(uuid, uuid[]) to authenticated;

create or replace function public.record_message(
  p_sender uuid,
  p_lead uuid,
  p_channel channel,
  p_chat_key text,
  p_subject text,
  p_provider_message_id text,
  p_direction text,
  p_body text,
  p_sent_at timestamptz,
  p_sender_name text default null,
  p_raw jsonb default null,
  p_from_outto boolean default false
)
returns table (conversation_id uuid, message_id uuid, inserted boolean, is_reply boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  c uuid;
  m uuid;
  camp uuid;
  last_at timestamptz;
  handled timestamptz;
  reply boolean := false;
  fresh boolean := false;
begin
  if p_direction not in ('inbound', 'outbound') then
    raise exception 'bad direction %', p_direction;
  end if;

  select e.campaign_id into camp from enrollments e
    where e.lead_id = p_lead and (e.sender_id = p_sender or e.email_sender_id = p_sender)
    order by e.created_at desc limit 1;

  insert into conversations (sender_id, lead_id, campaign_id, channel, unipile_chat_id, subject, last_message_at)
  values (p_sender, p_lead, camp, p_channel, p_chat_key, nullif(p_subject, ''), p_sent_at)
  on conflict (unipile_chat_id) do update set
    lead_id = coalesce(conversations.lead_id, excluded.lead_id),
    campaign_id = coalesce(conversations.campaign_id, excluded.campaign_id),
    subject = coalesce(conversations.subject, excluded.subject)
  returning id, last_message_at, handled_at into c, last_at, handled;

  if p_provider_message_id is not null then
    select id into m from messages where unipile_message_id = p_provider_message_id;
    if found then
      return query select c, m, false, false;
      return;
    end if;
  end if;
  if p_direction = 'outbound' then
    select id into m from messages
      where conversation_id = c and direction = 'outbound' and body = p_body
        and abs(extract(epoch from sent_at - p_sent_at)) < 900
      limit 1;
    if found then
      update messages set unipile_message_id = coalesce(unipile_message_id, p_provider_message_id) where id = m;
      return query select c, m, false, false;
      return;
    end if;
  end if;

  if p_direction = 'inbound' and p_lead is not null then
    -- a reply: the lead was already in one of our campaigns when they wrote
    reply := exists (select 1 from enrollments e where e.lead_id = p_lead and e.created_at <= p_sent_at);
    -- and nobody has answered or closed the thread since
    fresh := reply and (handled is null or handled < p_sent_at);
  end if;

  insert into messages (conversation_id, unipile_message_id, direction, body, subject, sender_name, sent_at, raw, ai_status)
  values (c, p_provider_message_id, p_direction, p_body, nullif(p_subject, ''), p_sender_name, p_sent_at, p_raw,
          case when p_direction = 'inbound' then (case when fresh then 'pending' else 'skipped' end) end)
  on conflict (unipile_message_id) do nothing
  returning id into m;
  if m is null then
    select id into m from messages where unipile_message_id = p_provider_message_id;
    return query select c, m, false, false;
    return;
  end if;

  update conversations set
    last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
    preview = case when p_sent_at >= coalesce(last_at, p_sent_at) or preview is null then left(p_body, 280) else preview end
  where id = c;

  if reply then
    update conversations set
      last_inbound_at = greatest(coalesce(last_inbound_at, p_sent_at), p_sent_at)
    where id = c;
    if fresh then
      update conversations set needs_reply = true, handled_at = null, handled_by = null where id = c;
    end if;
    update enrollments set status = 'stopped', stop_reason = 'replied'
      where lead_id = p_lead and status in ('active', 'waiting');
    update leads set last_touched_at = greatest(coalesce(last_touched_at, p_sent_at), p_sent_at) where id = p_lead;
    insert into events (type, lead_id, campaign_id, sender_id, payload)
      values ('reply.received', p_lead, camp, p_sender, jsonb_build_object('conversation_id', c, 'channel', p_channel, 'message_id', m, 'late', not fresh));
  elsif p_direction = 'outbound' and not p_from_outto then
    update conversations set needs_reply = false, handled_at = greatest(coalesce(handled_at, p_sent_at), p_sent_at)
      where id = c and coalesce(last_inbound_at, '-infinity'::timestamptz) <= p_sent_at;
    -- a send we couldn't confirm turned out to have gone through
    update drafts set status = 'sent', error = null
      where conversation_id = c and kind = 'reply' and status = 'failed' and btrim(body) = btrim(p_body);
    update drafts set status = 'discarded', error = 'Answered outside Outto'
      where conversation_id = c and kind = 'reply' and status in ('pending_generation', 'awaiting_review', 'failed')
        and created_at <= p_sent_at;
    -- someone messaged the lead themselves: stop the automated sequence so it doesn't talk over them,
    -- unless Outto was sending to this lead at the time (its own send echoed back before it was recorded)
    if p_lead is not null and not exists (
      select 1 from tasks t join enrollments e2 on e2.id = t.enrollment_id
      where e2.lead_id = p_lead and t.action in ('message', 'voice_note', 'inmail', 'email', 'invite')
        and (t.status = 'claimed' or t.done_at >= p_sent_at - interval '15 minutes')
    ) then
      update enrollments set status = 'stopped', stop_reason = 'manual_message'
        where lead_id = p_lead and status in ('active', 'waiting') and created_at <= p_sent_at;
    end if;
  end if;

  return query select c, m, true, fresh;
end $$;
revoke execute on function public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean) to service_role;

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
    where t.status = 'done' and t.action in ('invite', 'message', 'voice_note', 'inmail', 'email') and t.enrollment_id is not null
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
    (select count(*) from sent s join enrollments e2 on e2.id = s.enrollment_id where e2.campaign_id = c.id and s.action in ('message', 'voice_note', 'inmail')),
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
    case when st.type in ('view_profile', 'like_post', 'comment_post', 'invite', 'message', 'voice_note', 'inmail', 'email') then
      (select count(distinct x.id) from (
         select enrollment_id as id from step_tasks where step_id = st.id::text
         union select id from e where e.current_step = st.idx and e.status in ('active', 'waiting')
       ) x)
    else (select count(*) from e where e.current_step >= st.idx or e.status = 'completed') end,
    case when st.type in ('view_profile', 'like_post', 'comment_post', 'invite', 'message', 'voice_note', 'inmail', 'email') then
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
    where status = 'done' and action in ('invite', 'message', 'voice_note', 'inmail', 'email') and done_at >= since.t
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
