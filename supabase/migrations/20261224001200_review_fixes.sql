-- Review fixes for R6–R8.

-- 1. A step that was skipped (no recent post to like, invite already pending...) isn't a webhook
--    event: receivers would act on something that didn't happen.
create or replace function public.enqueue_webhooks() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text := public.webhook_event_name(new.type);
begin
  if v_name is null or new.workspace_id is null then return null; end if;
  if new.type like 'task.%' and new.payload ? 'skipped' then return null; end if;
  insert into webhook_deliveries (endpoint_id, workspace_id, event_id, event_type)
  select e.id, e.workspace_id, new.id, v_name
  from webhook_endpoints e
  where e.workspace_id = new.workspace_id and e.status = 'active' and v_name = any (e.events)
  on conflict do nothing;
  return null;
end $$;

-- 2. While the plan has ended, no LinkedIn account becomes healthy again by any route: a person
--    resuming one is told why; a reconnect or a Unipile status report keeps it paused, marked
--    "Plan ended", so restarting the plan resumes it.
create or replace function public.enforce_seats() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_reason text; v_org uuid; v_blocked boolean;
begin
  if tg_op = 'UPDATE' and new.status in ('ok', 'connecting') and old.status is distinct from new.status then
    select o.billing_blocked into v_blocked from workspaces w join organizations o on o.id = w.organization_id where w.id = new.workspace_id;
    if v_blocked then
      if old.status = 'paused' and coalesce(auth.role(), '') in ('authenticated', 'anon') then
        raise exception 'Your plan has ended. An admin can restart it in Settings → Billing.' using errcode = 'OT003';
      end if;
      new.status := 'paused';
      new.status_detail := 'Plan ended';
    end if;
  end if;
  if new.channel <> 'linkedin' or new.status = 'disconnected' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'disconnected' then return new; end if;
  select organization_id into v_org from workspaces where id = new.workspace_id;
  perform 1 from organizations where id = v_org for update;
  v_reason := public.seat_blocker(new.workspace_id, new.id);
  if v_reason is not null then raise exception '%', v_reason using errcode = 'OT001'; end if;
  return new;
end $$;

-- 3. Client registration is open (MCP clients sign themselves up): limit it per address and
--    clear out clients nobody uses.
alter table public.oauth_clients add column created_ip text;
create index oauth_clients_ip_idx on public.oauth_clients (created_ip, created_at);

select cron.schedule('outto-oauth-cleanup', '17 3 * * *', $$
  delete from public.oauth_clients c
  where c.created_at < now() - interval '30 days'
    and coalesce(c.last_used_at, c.created_at) < now() - interval '30 days'
    and not exists (select 1 from public.oauth_grants g where g.client_id = c.client_id and g.revoked_at is null);
  delete from public.oauth_codes where expires_at < now() - interval '1 day';
$$);
