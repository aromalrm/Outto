-- When an enrollment ends (stopped, completed, failed), cancel what it still had queued.
create or replace function public.on_enrollment_end()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('stopped', 'completed', 'failed') and old.status in ('active', 'waiting') then
    update tasks set status = 'cancelled' where enrollment_id = new.id and status = 'queued';
    update drafts set status = 'discarded'
      where enrollment_id = new.id and status in ('pending_generation', 'awaiting_review', 'approved');
    new.next_run_at := null;
  end if;
  return new;
end $$;
revoke execute on function public.on_enrollment_end() from public, anon, authenticated;

drop trigger if exists enrollments_end on public.enrollments;
create trigger enrollments_end before update of status on public.enrollments
  for each row execute function public.on_enrollment_end();
