-- Also discard approved drafts that were waiting to send (status 'sending') once their queued task is cancelled.
-- A task already claimed or done is left alone: the send may be in flight.
create or replace function public.on_enrollment_end()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('stopped', 'completed', 'failed') and old.status in ('active', 'waiting') then
    update tasks set status = 'cancelled' where enrollment_id = new.id and status = 'queued';
    update drafts d set status = 'discarded'
      where d.enrollment_id = new.id
        and (
          d.status in ('pending_generation', 'awaiting_review', 'approved')
          or (d.status = 'sending' and not exists (
            select 1 from tasks t where t.draft_id = d.id and t.status in ('claimed', 'done')
          ))
        );
    new.next_run_at := null;
  end if;
  return new;
end $$;
revoke execute on function public.on_enrollment_end() from public, anon, authenticated;
