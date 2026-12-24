alter table public.drafts
  add column if not exists generating_at timestamptz,
  add column if not exists generation_attempts int not null default 0;

create index if not exists drafts_pending_generation on public.drafts (created_at) where status = 'pending_generation';

-- Leases pending AI drafts to one worker for 5 minutes. Service role only.
create or replace function public.claim_pending_drafts(p_limit int)
returns setof public.drafts
language sql
security definer
set search_path = public
as $$
  with picked as (
    select d.id
    from drafts d
    join enrollments e on e.id = d.enrollment_id
    join campaigns c on c.id = e.campaign_id
    where d.status = 'pending_generation'
      and d.kind = 'step'
      and (d.generating_at is null or d.generating_at < now() - interval '5 minutes')
      and e.status in ('active', 'waiting')
      and c.status = 'active'
    order by coalesce(d.due_at, d.created_at)
    limit p_limit
    for update of d skip locked
  )
  update drafts d
     set generating_at = now(), generation_attempts = d.generation_attempts + 1
    from picked
   where d.id = picked.id
  returning d.*;
$$;

revoke execute on function public.claim_pending_drafts(int) from public, anon, authenticated;
grant execute on function public.claim_pending_drafts(int) to service_role;
