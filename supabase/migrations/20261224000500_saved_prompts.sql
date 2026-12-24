-- R2: prompt library. AI step prompts the team saves once and reuses across campaigns.
create table if not exists public.saved_prompts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  prompt text not null check (length(prompt) between 1 and 2000),
  -- the step it was written for (message, email, ...); null fits any step
  step_type text,
  created_by uuid references public.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists saved_prompts_created_by_idx on public.saved_prompts (created_by);

alter table public.saved_prompts enable row level security;
create policy members_read on public.saved_prompts for select to authenticated using ((select public.is_member()));
create policy members_insert on public.saved_prompts for insert to authenticated
  with check ((select public.is_member()) and created_by = (select auth.uid()));
-- the author or an admin can remove one
create policy author_or_admin_delete on public.saved_prompts for delete to authenticated
  using (created_by = (select auth.uid()) or (select public.is_admin()));
grant select, insert, delete on public.saved_prompts to authenticated;
