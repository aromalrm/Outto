-- Campaign engine support.

-- AI steps create a draft that waits for generation (phase 3) before review.
alter type public.draft_status add value if not exists 'pending_generation' before 'awaiting_review';

-- Enrollment state the scheduler needs.
alter table public.enrollments
  add column if not exists step_entered_at timestamptz not null default now(),
  add column if not exists email_sender_id uuid references public.sender_accounts (id),
  add column if not exists connected_at timestamptz,
  add column if not exists email_thread_id text;
create index if not exists enrollments_email_sender_idx on public.enrollments (email_sender_id);

-- Saves a whole sequence atomically. Structure (add, remove, reorder, change type) is only
-- allowed while the campaign is a draft; after launch only step settings can change.
create or replace function public.save_sequence(p_campaign uuid, p_steps jsonb)
returns void language plpgsql security invoker set search_path = public as $$
declare
  v_status campaign_status;
  v_existing text;
  v_incoming text;
  s jsonb;
  i int := 0;
begin
  select status into v_status from campaigns where id = p_campaign for update;
  if v_status is null then raise exception 'campaign not found'; end if;
  if jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) > 30 then
    raise exception 'a sequence has at most 30 steps';
  end if;

  if v_status = 'draft' then
    delete from campaign_steps where campaign_id = p_campaign;
    for s in select * from jsonb_array_elements(p_steps) loop
      insert into campaign_steps (id, campaign_id, position, type, channel, config)
      values ((s ->> 'id')::uuid, p_campaign, i, s ->> 'type', nullif(s ->> 'channel', '')::channel, coalesce(s -> 'config', '{}'::jsonb));
      i := i + 1;
    end loop;
  else
    select string_agg(id::text || ':' || type, ',' order by position) into v_existing from campaign_steps where campaign_id = p_campaign;
    select string_agg((e ->> 'id') || ':' || (e ->> 'type'), ',' order by ord) into v_incoming
      from jsonb_array_elements(p_steps) with ordinality as t(e, ord);
    if coalesce(v_existing, '') <> coalesce(v_incoming, '') then
      raise exception 'steps can''t be added, removed or reordered after launch';
    end if;
    for s in select * from jsonb_array_elements(p_steps) loop
      update campaign_steps set config = coalesce(s -> 'config', '{}'::jsonb)
      where id = (s ->> 'id')::uuid and campaign_id = p_campaign;
    end loop;
  end if;
end $$;

revoke execute on function public.save_sequence(uuid, jsonb) from public, anon;
grant execute on function public.save_sequence(uuid, jsonb) to authenticated;
