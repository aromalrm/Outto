-- R5b: LinkedIn seat pool.
-- An organization holds a number of LinkedIn seats (set by billing; null = no limit yet).
-- Admins can hand a fixed share to a workspace; a workspace without a share draws on what's left.
-- A seat is a LinkedIn sender that isn't disconnected. Mailboxes don't take seats.

alter table public.organizations add column linkedin_seats int check (linkedin_seats >= 0);
alter table public.workspaces add column linkedin_seats int check (linkedin_seats >= 0);
alter table public.connect_requests add column error text;

-- only billing (the service role) changes the organization's seat count
create or replace function public.guard_org_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- people in the app can't; billing (service role) and migrations can
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then return new; end if;
  if new.linkedin_seats is distinct from old.linkedin_seats then
    raise exception 'Seats change with your plan.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_org_update before update on public.organizations
  for each row execute function public.guard_org_update();

/* Why another LinkedIn account can't be connected to this workspace, or null if it can. */
create or replace function public.seat_blocker(p_ws uuid, p_exclude uuid default null) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_org uuid;
  v_org_seats int;
  v_ws_seats int;
  v_org_used int;
  v_ws_used int;
  v_reserved int;
begin
  select w.organization_id, o.linkedin_seats, w.linkedin_seats into v_org, v_org_seats, v_ws_seats
  from workspaces w join organizations o on o.id = w.organization_id where w.id = p_ws;
  if v_org is null or (coalesce(auth.role(), '') <> 'service_role' and not public.can_access_workspace(p_ws)) then
    return 'Workspace not found.';
  end if;

  select count(*) filter (where s.workspace_id = p_ws), count(*) into v_ws_used, v_org_used
  from sender_accounts s join workspaces w on w.id = s.workspace_id
  where w.organization_id = v_org and s.channel = 'linkedin' and s.status <> 'disconnected'
    and s.id is distinct from p_exclude;

  if v_ws_seats is not null and v_ws_used >= v_ws_seats then
    return format('This workspace has used its %s LinkedIn seat%s. An admin can give it more in Settings.', v_ws_seats, case when v_ws_seats = 1 then '' else 's' end);
  end if;
  if v_org_seats is null then return null; end if;
  if v_org_used >= v_org_seats then
    return format('All %s LinkedIn seat%s are in use. Remove an account or add seats.', v_org_seats, case when v_org_seats = 1 then '' else 's' end);
  end if;
  if v_ws_seats is null then
    -- seats promised to other workspaces but not used yet aren't free for this one
    select coalesce(sum(greatest(w.linkedin_seats - coalesce(u.used, 0), 0)), 0) into v_reserved
    from workspaces w
    left join lateral (
      select count(*)::int used from sender_accounts s
      where s.workspace_id = w.id and s.channel = 'linkedin' and s.status <> 'disconnected' and s.id is distinct from p_exclude
    ) u on true
    where w.organization_id = v_org and w.id <> p_ws and w.linkedin_seats is not null and w.archived_at is null;
    if v_org_used + v_reserved >= v_org_seats then
      return 'The free LinkedIn seats are set aside for other workspaces. An admin can change that in Settings.';
    end if;
  end if;
  return null;
end $$;
revoke all on function public.seat_blocker(uuid, uuid) from public, anon;
grant execute on function public.seat_blocker(uuid, uuid) to authenticated, service_role;

-- every way a LinkedIn sender starts holding a seat goes through here
create or replace function public.enforce_seats() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_reason text; v_org uuid;
begin
  if new.channel <> 'linkedin' or new.status = 'disconnected' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'disconnected' then return new; end if;
  -- one connect at a time per organization, so two can't take the last seat together
  select organization_id into v_org from workspaces where id = new.workspace_id;
  perform 1 from organizations where id = v_org for update;
  v_reason := public.seat_blocker(new.workspace_id, new.id);
  if v_reason is not null then raise exception '%', v_reason using errcode = 'OT001'; end if;
  return new;
end $$;
create trigger enforce_seats before insert or update of status on public.sender_accounts
  for each row execute function public.enforce_seats();

-- a workspace's share comes out of the organization's seats
create or replace function public.check_seat_shares() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_total int; v_shared int;
begin
  if new.linkedin_seats is null or new.archived_at is not null then return new; end if;
  select linkedin_seats into v_total from organizations where id = new.organization_id for update;
  if v_total is null then return new; end if;
  select coalesce(sum(linkedin_seats), 0) into v_shared
  from workspaces where organization_id = new.organization_id and id <> new.id and linkedin_seats is not null and archived_at is null;
  if v_shared + new.linkedin_seats > v_total then
    raise exception 'That gives out % seats, but the organization has %.', v_shared + new.linkedin_seats, v_total using errcode = 'OT002';
  end if;
  return new;
end $$;
create trigger check_seat_shares before insert or update of linkedin_seats, archived_at on public.workspaces
  for each row execute function public.check_seat_shares();

/* Seats for the caller's organization, and per workspace they can open. */
create or replace function public.seat_usage() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'total', o.linkedin_seats,
    'used', (select count(*) from sender_accounts s join workspaces w on w.id = s.workspace_id
             where w.organization_id = o.id and s.channel = 'linkedin' and s.status <> 'disconnected'),
    'shared', (select coalesce(sum(linkedin_seats), 0) from workspaces where organization_id = o.id and linkedin_seats is not null and archived_at is null),
    'workspaces', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', w.id, 'name', w.name, 'seats', w.linkedin_seats,
        'used', (select count(*) from sender_accounts s where s.workspace_id = w.id and s.channel = 'linkedin' and s.status <> 'disconnected')
      ) order by w.created_at)
      from workspaces w where w.organization_id = o.id and w.archived_at is null and public.can_access_workspace(w.id)
    ), '[]'::jsonb)
  )
  from organizations o where o.id = public.my_organization_id();
$$;
revoke all on function public.seat_usage() from public, anon;
grant execute on function public.seat_usage() to authenticated;
