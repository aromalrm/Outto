-- Address Supabase advisor findings on the initial schema.

-- Trigger-only functions: never callable through the API.
revoke execute on function public.guard_user_update() from public, anon, authenticated;
revoke execute on function public.handle_new_auth_user() from public, anon, authenticated;

-- RLS helpers: needed by signed-in users only (they only report on the caller).
revoke execute on function public.is_member() from public, anon;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_member() to authenticated;
grant execute on function public.is_admin() to authenticated;

-- Evaluate auth.uid() once per statement, and merge overlapping permissive policies.
drop policy self_update on public.users;
drop policy admins_manage on public.users;
create policy update_self_or_admin on public.users for update to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()))
  with check (id = (select auth.uid()) or (select public.is_admin()));

drop policy own_requests on public.connect_requests;
create policy own_requests on public.connect_requests for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy admins_write on public.integrations;
create policy admins_insert on public.integrations for insert to authenticated with check ((select public.is_admin()));
create policy admins_update on public.integrations for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy admins_delete on public.integrations for delete to authenticated using ((select public.is_admin()));

-- Covering indexes for foreign keys.
create index if not exists campaigns_owner_idx on public.campaigns (owner_user_id);
create index if not exists connect_requests_user_idx on public.connect_requests (user_id);
create index if not exists conversations_campaign_idx on public.conversations (campaign_id);
create index if not exists conversations_lead_idx on public.conversations (lead_id);
create index if not exists conversations_sender_idx on public.conversations (sender_id);
create index if not exists drafts_conversation_idx on public.drafts (conversation_id);
create index if not exists drafts_enrollment_idx on public.drafts (enrollment_id);
create index if not exists drafts_reviewed_by_idx on public.drafts (reviewed_by);
create index if not exists drafts_step_idx on public.drafts (step_id);
create index if not exists enrollments_sender_idx on public.enrollments (sender_id);
create index if not exists integrations_updated_by_idx on public.integrations (updated_by);
create index if not exists lead_list_members_lead_idx on public.lead_list_members (lead_id);
create index if not exists lead_lists_created_by_idx on public.lead_lists (created_by);
create index if not exists leads_owner_idx on public.leads (owner_user_id);
create index if not exists messages_conversation_idx on public.messages (conversation_id);
create index if not exists sender_accounts_owner_idx on public.sender_accounts (owner_user_id);
create index if not exists suppressions_created_by_idx on public.suppressions (created_by);
create index if not exists suppressions_lead_idx on public.suppressions (lead_id);
create index if not exists tasks_draft_idx on public.tasks (draft_id);
create index if not exists tasks_enrollment_idx on public.tasks (enrollment_id);
