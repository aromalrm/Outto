-- Only admins may lift suppressions that protect people who asked not to be contacted.
create policy protect_reasons on public.suppressions as restrictive for delete to authenticated
  using (
    reason not in ('unsubscribed', 'complained', 'not_interested', 'invalid_recipient', 'employee')
    or (select public.is_admin())
  );
