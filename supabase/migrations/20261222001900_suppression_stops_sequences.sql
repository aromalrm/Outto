/*
 * A new suppression stops the live sequences of everyone it covers (by lead, email, LinkedIn URL,
 * company domain or email domain). The enrollment-end trigger then cancels their queued sends and
 * discards drafts waiting for review. The scheduler also checks again right before each send.
 */
create or replace function public.on_suppression_added()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.expires_at is not null and new.expires_at <= now() then return new; end if;
  update enrollments e set status = 'stopped', stop_reason = 'suppressed'
  from leads l
  left join companies c on c.id = l.company_id
  where e.lead_id = l.id
    and e.status in ('active', 'waiting')
    and (
      (new.lead_id is not null and l.id = new.lead_id)
      or (new.email is not null and lower(l.email) = lower(new.email))
      or (new.linkedin_url is not null and l.linkedin_url = new.linkedin_url)
      or (new.domain is not null and (lower(c.domain) = lower(new.domain) or lower(split_part(l.email, '@', 2)) = lower(new.domain)))
    );
  return new;
end $$;
revoke execute on function public.on_suppression_added() from public, anon, authenticated;

drop trigger if exists suppression_stops_sequences on public.suppressions;
create trigger suppression_stops_sequences after insert on public.suppressions
  for each row execute function public.on_suppression_added();

/* For the scheduler (service role): is this lead suppressed right now? */
create or replace function public.lead_is_suppressed(p_lead uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_suppressed(l.id, l.email, l.linkedin_url, c.domain)
                   from leads l left join companies c on c.id = l.company_id where l.id = p_lead), false);
$$;
revoke execute on function public.lead_is_suppressed(uuid) from public, anon, authenticated;
grant execute on function public.lead_is_suppressed(uuid) to service_role;
