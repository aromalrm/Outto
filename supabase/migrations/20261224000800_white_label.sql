-- R5c: white label. An organization can show its own name, logo, favicon and colour,
-- and serve the app on its own domains (added to the Vercel project through its API).

alter table public.organizations
  add column brand_name text check (char_length(brand_name) between 1 and 60),
  add column brand_logo_url text check (brand_logo_url ~ '^https://'),
  add column brand_favicon_url text check (brand_favicon_url ~ '^https://'),
  add column brand_accent text check (brand_accent ~ '^#[0-9a-f]{6}$');

create table public.custom_domains (
  hostname text primary key check (hostname ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  organization_id uuid not null references public.organizations (id) on delete cascade default public.my_organization_id(),
  status text not null default 'pending' check (status in ('pending', 'active', 'error')),
  -- what Vercel asks for: TXT challenge, or the A / CNAME record the domain should point at
  dns jsonb not null default '[]'::jsonb,
  detail text,
  checked_at timestamptz,
  created_at timestamptz not null default now()
);
create index custom_domains_org_idx on public.custom_domains (organization_id);

alter table public.custom_domains enable row level security;
-- written only by the server (it talks to Vercel); admins read their own
create policy admins_read on public.custom_domains for select to authenticated
  using ((select public.is_admin()) and organization_id = (select public.my_organization_id()));
grant select on public.custom_domains to authenticated;
grant all on public.custom_domains to service_role;

/* The branding for a custom domain, or null. Public: the sign-in page on that domain needs it. */
create or replace function public.branding_for_host(p_host text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', o.brand_name, 'logo', o.brand_logo_url, 'favicon', o.brand_favicon_url, 'accent', o.brand_accent)
  from custom_domains d join organizations o on o.id = d.organization_id
  where d.hostname = lower(p_host) and d.status = 'active';
$$;
revoke all on function public.branding_for_host(text) from public;
grant execute on function public.branding_for_host(text) to anon, authenticated, service_role;

-- logos and favicons: public images, written by the server only
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 1048576, array['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon'])
on conflict (id) do nothing;

-- anon only reaches branding through branding_for_host
revoke all on public.custom_domains from anon;
