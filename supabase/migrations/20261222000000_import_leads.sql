-- Lead import: dedupe on LinkedIn URL then email, fill blanks on existing leads,
-- upsert companies by domain, flag suppressed leads and add everyone to a list.
-- SECURITY INVOKER: runs with the caller's RLS (members only).

create unique index if not exists companies_name_nodomain on public.companies (lower(name)) where domain is null;

create or replace function public.is_suppressed(p_lead_id uuid, p_email text, p_linkedin_url text, p_domain text)
returns boolean language sql stable set search_path = public as $$
  select exists (
    select 1 from suppressions s
    where (s.expires_at is null or s.expires_at > now())
      and (
        (p_lead_id is not null and s.lead_id = p_lead_id)
        or (p_email is not null and lower(s.email) = lower(p_email))
        or (p_linkedin_url is not null and s.linkedin_url = p_linkedin_url)
        or (p_domain is not null and lower(s.domain) = lower(p_domain))
        or (p_email is not null and lower(s.domain) = lower(split_part(p_email, '@', 2)))
      )
  );
$$;

create or replace function public.import_leads(p_list_id uuid, p_rows jsonb, p_source text default 'csv')
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  r jsonb;
  v_company uuid;
  v_lead uuid;
  v_email text;
  v_li text;
  v_domain text;
  v_cname text;
  n_inserted int := 0;
  n_updated int := 0;
  n_suppressed int := 0;
  n_skipped int := 0;
begin
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a json array';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'import at most 1000 rows per call';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_email := nullif(lower(trim(r ->> 'email')), '');
    v_li := nullif(trim(r ->> 'linkedin_url'), '');
    v_domain := nullif(lower(trim(r ->> 'company_domain')), '');
    v_cname := nullif(trim(r ->> 'company_name'), '');

    if v_email is null and v_li is null then
      n_skipped := n_skipped + 1;
      continue;
    end if;

    begin
      -- company
      v_company := null;
      if v_domain is not null then
        insert into companies (domain, name) values (v_domain, v_cname)
        on conflict (domain) do update set name = coalesce(companies.name, excluded.name)
        returning id into v_company;
      elsif v_cname is not null then
        select id into v_company from companies where domain is null and lower(name) = lower(v_cname);
        if v_company is null then
          insert into companies (name) values (v_cname) returning id into v_company;
        end if;
      end if;

      -- existing lead?
      v_lead := null;
      if v_li is not null then
        select id into v_lead from leads where linkedin_url = v_li;
      end if;
      if v_lead is null and v_email is not null then
        select id into v_lead from leads where lower(email) = v_email;
      end if;

      if v_lead is null then
        insert into leads (company_id, full_name, first_name, last_name, title, email, linkedin_url, location, properties, source)
        values (
          v_company,
          nullif(r ->> 'full_name', ''), nullif(r ->> 'first_name', ''), nullif(r ->> 'last_name', ''),
          nullif(r ->> 'title', ''), v_email, v_li, nullif(r ->> 'location', ''),
          coalesce(r -> 'properties', '{}'::jsonb), p_source
        )
        returning id into v_lead;
        n_inserted := n_inserted + 1;
      else
        update leads l set
          company_id = coalesce(l.company_id, v_company),
          full_name = coalesce(l.full_name, nullif(r ->> 'full_name', '')),
          first_name = coalesce(l.first_name, nullif(r ->> 'first_name', '')),
          last_name = coalesce(l.last_name, nullif(r ->> 'last_name', '')),
          title = coalesce(l.title, nullif(r ->> 'title', '')),
          location = coalesce(l.location, nullif(r ->> 'location', '')),
          linkedin_url = coalesce(l.linkedin_url,
            case when v_li is not null and not exists (select 1 from leads o where o.linkedin_url = v_li) then v_li end),
          email = coalesce(l.email,
            case when v_email is not null and not exists (select 1 from leads o where lower(o.email) = v_email) then v_email end),
          properties = coalesce(r -> 'properties', '{}'::jsonb) || l.properties
        where l.id = v_lead;
        n_updated := n_updated + 1;
      end if;

      if p_list_id is not null then
        insert into lead_list_members (list_id, lead_id) values (p_list_id, v_lead) on conflict do nothing;
      end if;

      if is_suppressed(v_lead, v_email, v_li, v_domain) then
        n_suppressed := n_suppressed + 1;
      end if;
    exception when unique_violation then
      n_skipped := n_skipped + 1;
    end;
  end loop;

  return jsonb_build_object('inserted', n_inserted, 'updated', n_updated, 'suppressed', n_suppressed, 'skipped', n_skipped);
end $$;

revoke execute on function public.import_leads(uuid, jsonb, text) from public, anon;
grant execute on function public.import_leads(uuid, jsonb, text) to authenticated;
revoke execute on function public.is_suppressed(uuid, text, text, text) from public, anon;
grant execute on function public.is_suppressed(uuid, text, text, text) to authenticated;

-- Leads with a live suppression, for badges and enrollment checks.
create or replace view public.lead_suppression_status with (security_invoker = true) as
  select l.id as lead_id,
         public.is_suppressed(l.id, l.email, l.linkedin_url, c.domain) as suppressed
  from public.leads l left join public.companies c on c.id = l.company_id;
