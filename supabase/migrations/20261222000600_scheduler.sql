-- Scheduler primitives. Called only by the server with the service role.

-- One draft per enrollment step.
create unique index if not exists drafts_one_per_step on public.drafts (enrollment_id, step_id) where kind = 'step';
create index if not exists tasks_sender_done on public.tasks (sender_id, action, done_at desc) where status in ('done', 'claimed');

-- Leases due enrollments of active campaigns for 10 minutes, so overlapping ticks never
-- process the same enrollment and a crashed tick is retried.
create or replace function public.claim_due_enrollments(p_limit int)
returns setof public.enrollments language sql security definer set search_path = public as $$
  with due as (
    select e.id from enrollments e
    join campaigns c on c.id = e.campaign_id
    where e.status = 'active' and e.next_run_at <= now() and c.status = 'active'
    order by e.next_run_at
    limit p_limit
    for update of e skip locked
  )
  update enrollments e set next_run_at = now() + interval '10 minutes'
  from due where e.id = due.id
  returning e.*;
$$;

-- Claims the next task a sender may run now, enforcing per-action daily/weekly caps and
-- the gap since its last action, all under a lock on the sender row.
-- p_caps: {"invite":{"daily":12,"weekly":100},"message":{"daily":30},...} keyed by task action.
create or replace function public.claim_task(p_sender uuid, p_caps jsonb, p_day_start timestamptz, p_week_start timestamptz, p_gap_seconds int)
returns setof public.tasks language plpgsql security definer set search_path = public as $$
declare
  v_task tasks;
begin
  perform 1 from sender_accounts where id = p_sender and status = 'ok' for update skip locked;
  if not found then return; end if;

  -- respect the gap since the last action (and never run two at once)
  if exists (
    select 1 from tasks
    where sender_id = p_sender
      and ((status = 'done' and done_at > now() - make_interval(secs => p_gap_seconds))
        or (status = 'claimed' and coalesce(done_at, created_at) > now() - interval '10 minutes'))
  ) then return; end if;

  select t.* into v_task
  from tasks t
  left join enrollments e on e.id = t.enrollment_id
  left join campaigns c on c.id = e.campaign_id
  where t.sender_id = p_sender
    and t.status = 'queued'
    and t.run_at <= now()
    and (t.enrollment_id is null or (e.status in ('active', 'waiting') and c.status = 'active'))
    and p_caps ? t.action
    and (select count(*) from tasks d where d.sender_id = p_sender and d.action = t.action
           and d.status in ('done', 'claimed') and d.done_at >= p_day_start) < (p_caps -> t.action ->> 'daily')::int
    and (p_caps -> t.action -> 'weekly' is null
         or (select count(*) from tasks d where d.sender_id = p_sender and d.action = t.action
               and d.status in ('done', 'claimed') and d.done_at >= p_week_start) < (p_caps -> t.action ->> 'weekly')::int)
  order by t.run_at
  limit 1
  for update of t skip locked;

  if v_task.id is null then return; end if;
  -- done_at doubles as "claimed at" so in-flight claims count against today's caps
  update tasks set status = 'claimed', attempts = attempts + 1, done_at = now() where id = v_task.id returning * into v_task;
  return next v_task;
end $$;

revoke execute on function public.claim_due_enrollments(int) from public, anon, authenticated;
revoke execute on function public.claim_task(uuid, jsonb, timestamptz, timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_due_enrollments(int) to service_role;
grant execute on function public.claim_task(uuid, jsonb, timestamptz, timestamptz, int) to service_role;
