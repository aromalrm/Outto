-- R6: Stripe billing. One subscription per organization, quantity = LinkedIn seats.
-- The Stripe webhook (service role) is the only writer of these columns.

alter table public.organizations
  add column stripe_customer_id text unique,
  add column stripe_subscription_id text unique,
  add column plan_status text not null default 'none'
    check (plan_status in ('none', 'trialing', 'active', 'past_due', 'incomplete', 'incomplete_expired', 'unpaid', 'canceled', 'paused')),
  add column plan_interval text,
  add column plan_renews_at timestamptz,
  add column trial_ends_at timestamptz,
  add column cancel_at timestamptz,
  -- the plan ended: nothing sends and nothing connects until it restarts
  add column billing_blocked boolean not null default false;

-- people in the app can't change seats or anything billing; billing (service role) and migrations can
create or replace function public.guard_org_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then return new; end if;
  if new.linkedin_seats is distinct from old.linkedin_seats
    or new.stripe_customer_id is distinct from old.stripe_customer_id
    or new.stripe_subscription_id is distinct from old.stripe_subscription_id
    or new.plan_status is distinct from old.plan_status
    or new.plan_interval is distinct from old.plan_interval
    or new.plan_renews_at is distinct from old.plan_renews_at
    or new.trial_ends_at is distinct from old.trial_ends_at
    or new.cancel_at is distinct from old.cancel_at
    or new.billing_blocked is distinct from old.billing_blocked then
    raise exception 'Billing changes go through your plan.' using errcode = '42501';
  end if;
  return new;
end $$;

-- an ended plan blocks new LinkedIn accounts
create or replace function public.seat_blocker(p_ws uuid, p_exclude uuid default null) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_org uuid;
  v_org_seats int;
  v_ws_seats int;
  v_org_used int;
  v_ws_used int;
  v_reserved int;
  v_blocked boolean;
begin
  select w.organization_id, o.linkedin_seats, w.linkedin_seats, o.billing_blocked into v_org, v_org_seats, v_ws_seats, v_blocked
  from workspaces w join organizations o on o.id = w.organization_id where w.id = p_ws;
  -- people in the app ask only about their own workspaces; the service role and migrations about any
  if v_org is null or (coalesce(auth.role(), '') in ('authenticated', 'anon') and not public.can_access_workspace(p_ws)) then
    return 'Workspace not found.';
  end if;
  if v_blocked then return 'Your plan has ended. An admin can restart it in Settings → Billing.'; end if;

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

-- senders paused because the plan ended stay paused until it restarts
create or replace function public.enforce_seats() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_reason text; v_org uuid; v_blocked boolean;
begin
  if tg_op = 'UPDATE' and old.status = 'paused' and new.status not in ('paused', 'disconnected') then
    select o.billing_blocked into v_blocked from workspaces w join organizations o on o.id = w.organization_id where w.id = new.workspace_id;
    if v_blocked then raise exception 'Your plan has ended. An admin can restart it in Settings → Billing.' using errcode = 'OT003'; end if;
  end if;
  if new.channel <> 'linkedin' or new.status = 'disconnected' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'disconnected' then return new; end if;
  select organization_id into v_org from workspaces where id = new.workspace_id;
  perform 1 from organizations where id = v_org for update;
  v_reason := public.seat_blocker(new.workspace_id, new.id);
  if v_reason is not null then raise exception '%', v_reason using errcode = 'OT001'; end if;
  return new;
end $$;
