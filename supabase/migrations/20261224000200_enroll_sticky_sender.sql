-- Enrolling: count the new LinkedIn steps (likes, comments, InMail) as needing a LinkedIn
-- account, and keep a lead with the teammate who already reached them in an earlier campaign.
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

  select bool_or(type in ('view_profile', 'like_post', 'comment_post', 'invite', 'wait_connected', 'message', 'inmail')), bool_or(type = 'email')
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
