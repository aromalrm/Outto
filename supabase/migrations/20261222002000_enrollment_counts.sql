/* Enrollment counts by campaign and status, counted in the database (a row read stops at 1,000). RLS applies. */
create or replace function public.enrollment_counts(p_campaign uuid default null)
returns table (campaign_id uuid, status text, n bigint)
language sql stable security invoker set search_path = public as $$
  select e.campaign_id, e.status::text, count(*)
  from enrollments e
  where p_campaign is null or e.campaign_id = p_campaign
  group by 1, 2
$$;
revoke execute on function public.enrollment_counts(uuid) from public, anon;
grant execute on function public.enrollment_counts(uuid) to authenticated, service_role;
