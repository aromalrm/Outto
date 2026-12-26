-- R4 review fixes: "leave out" is remembered, so later imports into the same list (and the hourly
-- follow of a post) don't put the same people back in review.

alter table public.lead_list_reviews add column dismissed_at timestamptz;
create index lead_list_reviews_waiting on public.lead_list_reviews (list_id, created_at) where dismissed_at is null;

create or replace function public.resolve_list_review(p_list uuid, p_leads uuid[], p_add boolean)
returns int language plpgsql set search_path = public as $$
declare n int;
begin
  if p_add then
    insert into lead_list_members (list_id, lead_id)
    select r.list_id, r.lead_id from lead_list_reviews r
    where r.list_id = p_list and r.dismissed_at is null and (p_leads is null or r.lead_id = any (p_leads))
    on conflict do nothing;
    delete from lead_list_reviews r
    where r.list_id = p_list and r.dismissed_at is null and (p_leads is null or r.lead_id = any (p_leads));
  else
    update lead_list_reviews r set dismissed_at = now()
    where r.list_id = p_list and r.dismissed_at is null and (p_leads is null or r.lead_id = any (p_leads));
  end if;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.resolve_list_review(uuid, uuid[], boolean) from public, anon;
grant execute on function public.resolve_list_review(uuid, uuid[], boolean) to authenticated;

-- a person left out of this list stays out: re-imports skip them instead of asking again
create or replace function public.import_leads(p_list_id uuid, p_rows jsonb, p_source text default 'csv', p_review boolean default false)
returns jsonb language plpgsql set search_path = public as $$
declare
  r jsonb;
  v_company uuid;
  v_lead uuid;
  v_email text;
  v_li text;
  v_pid text;
  v_domain text;
  v_cname text;
  v_lists text[];
  v_camps text[];
  n_inserted int := 0;
  n_updated int := 0;
  n_suppressed int := 0;
  n_skipped int := 0;
  n_review int := 0;
begin
  if current_workspace_id() is null then
    raise exception 'no workspace';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a json array';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'import at most 1000 rows per call';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_email := nullif(lower(trim(r ->> 'email')), '');
    v_li := nullif(trim(r ->> 'linkedin_url'), '');
    v_pid := nullif(trim(r ->> 'linkedin_provider_id'), '');
    v_domain := nullif(lower(trim(r ->> 'company_domain')), '');
    v_cname := nullif(trim(r ->> 'company_name'), '');

    if v_email is null and v_li is null and v_pid is null then
      n_skipped := n_skipped + 1;
      continue;
    end if;

    begin
      v_company := null;
      if v_domain is not null then
        insert into companies (domain, name) values (v_domain, v_cname)
        on conflict (workspace_id, domain) do update set name = coalesce(companies.name, excluded.name)
        returning id into v_company;
      elsif v_cname is not null then
        select id into v_company from companies where domain is null and lower(name) = lower(v_cname);
        if v_company is null then
          insert into companies (name) values (v_cname) returning id into v_company;
        end if;
      end if;

      v_lead := null;
      if v_pid is not null then
        select id into v_lead from leads where linkedin_provider_id = v_pid;
      end if;
      if v_lead is null and v_li is not null then
        select id into v_lead from leads where linkedin_url = v_li;
      end if;
      if v_lead is null and v_email is not null then
        select id into v_lead from leads where lower(email) = v_email;
      end if;

      v_lists := '{}';
      v_camps := '{}';
      if v_lead is null then
        insert into leads (company_id, full_name, first_name, last_name, title, email, linkedin_url, linkedin_provider_id, location, properties, source)
        values (
          v_company,
          nullif(r ->> 'full_name', ''), nullif(r ->> 'first_name', ''), nullif(r ->> 'last_name', ''),
          nullif(r ->> 'title', ''), v_email, v_li, v_pid, nullif(r ->> 'location', ''),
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
          linkedin_provider_id = coalesce(l.linkedin_provider_id,
            case when v_pid is not null and not exists (select 1 from leads o where o.linkedin_provider_id = v_pid) then v_pid end),
          email = coalesce(l.email,
            case when v_email is not null and not exists (select 1 from leads o where lower(o.email) = v_email) then v_email end),
          properties = coalesce(r -> 'properties', '{}'::jsonb) || l.properties
        where l.id = v_lead;
        n_updated := n_updated + 1;
        if p_review and p_list_id is not null
           and not exists (select 1 from lead_list_members m where m.list_id = p_list_id and m.lead_id = v_lead) then
          select coalesce(array_agg(distinct ll.name), '{}') into v_lists
            from lead_list_members m join lead_lists ll on ll.id = m.list_id
            where m.lead_id = v_lead and m.list_id <> p_list_id;
          select coalesce(array_agg(distinct c.name), '{}') into v_camps
            from enrollments e join campaigns c on c.id = e.campaign_id
            where e.lead_id = v_lead;
        end if;
      end if;

      if p_list_id is not null then
        if cardinality(v_lists) > 0 or cardinality(v_camps) > 0 then
          -- someone already left out of this list stays out
          if not exists (select 1 from lead_list_reviews d where d.list_id = p_list_id and d.lead_id = v_lead and d.dismissed_at is not null) then
            insert into lead_list_reviews (list_id, lead_id, other_lists, other_campaigns)
            values (p_list_id, v_lead, v_lists, v_camps)
            on conflict (list_id, lead_id) do update set other_lists = excluded.other_lists, other_campaigns = excluded.other_campaigns;
            n_review := n_review + 1;
          end if;
        else
          insert into lead_list_members (list_id, lead_id) values (p_list_id, v_lead) on conflict do nothing;
        end if;
      end if;

      if is_suppressed(v_lead, v_email, v_li, v_domain) then
        n_suppressed := n_suppressed + 1;
      end if;
    exception when unique_violation then
      n_skipped := n_skipped + 1;
    end;
  end loop;

  return jsonb_build_object('inserted', n_inserted, 'updated', n_updated, 'suppressed', n_suppressed, 'skipped', n_skipped, 'review', n_review);
end $$;
revoke execute on function public.import_leads(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.import_leads(uuid, jsonb, text, boolean) to authenticated;
