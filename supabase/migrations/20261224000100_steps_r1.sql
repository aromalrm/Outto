-- R1: tags on leads (the "Add tag" step), and a pause on invites when LinkedIn's weekly
-- invitation limit is hit (other actions keep running).
alter table public.leads add column if not exists tags text[] not null default '{}';
create index if not exists leads_tags_idx on public.leads using gin (tags);

alter table public.sender_accounts add column if not exists invite_paused_until timestamptz;

-- Adds a tag once, keeping the order tags were added in.
create or replace function public.add_lead_tag(p_lead uuid, p_tag text)
returns void language sql security definer set search_path = public as $$
  update leads set tags = array_append(tags, p_tag) where id = p_lead and not (p_tag = any(tags));
$$;
revoke execute on function public.add_lead_tag(uuid, text) from public, anon, authenticated;
grant execute on function public.add_lead_tag(uuid, text) to service_role;
