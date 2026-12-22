/*
 * Inbox review fixes.
 * - A message someone sends a lead from outside Outto (from LinkedIn or their mail app) stops the
 *   lead's sequence (stop_reason manual_message), unless Outto itself was sending to them then.
 * - Senders remember their own LinkedIn id, so one-to-one chats aren't mistaken for group chats
 *   when a webhook leaves it out.
 * - Chats found to be group chats or with people who aren't leads are remembered for a day,
 *   so repeat webhooks don't each cost a Unipile lookup.
 */
alter table public.sender_accounts add column if not exists provider_user_id text;

create table if not exists public.inbox_ignored_chats (
  sender_id uuid not null references public.sender_accounts (id) on delete cascade,
  chat_id text not null,
  reason text not null,
  checked_at timestamptz not null default now(),
  primary key (sender_id, chat_id)
);
alter table public.inbox_ignored_chats enable row level security;
revoke all on public.inbox_ignored_chats from anon, authenticated;

create or replace function public.record_message(
  p_sender uuid,
  p_lead uuid,
  p_channel channel,
  p_chat_key text,
  p_subject text,
  p_provider_message_id text,
  p_direction text,
  p_body text,
  p_sent_at timestamptz,
  p_sender_name text default null,
  p_raw jsonb default null,
  p_from_outto boolean default false
)
returns table (conversation_id uuid, message_id uuid, inserted boolean, is_reply boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  c uuid;
  m uuid;
  camp uuid;
  last_at timestamptz;
  handled timestamptz;
  reply boolean := false;
  fresh boolean := false;
begin
  if p_direction not in ('inbound', 'outbound') then
    raise exception 'bad direction %', p_direction;
  end if;

  select e.campaign_id into camp from enrollments e
    where e.lead_id = p_lead and (e.sender_id = p_sender or e.email_sender_id = p_sender)
    order by e.created_at desc limit 1;

  insert into conversations (sender_id, lead_id, campaign_id, channel, unipile_chat_id, subject, last_message_at)
  values (p_sender, p_lead, camp, p_channel, p_chat_key, nullif(p_subject, ''), p_sent_at)
  on conflict (unipile_chat_id) do update set
    lead_id = coalesce(conversations.lead_id, excluded.lead_id),
    campaign_id = coalesce(conversations.campaign_id, excluded.campaign_id),
    subject = coalesce(conversations.subject, excluded.subject)
  returning id, last_message_at, handled_at into c, last_at, handled;

  if p_provider_message_id is not null then
    select id into m from messages where unipile_message_id = p_provider_message_id;
    if found then
      return query select c, m, false, false;
      return;
    end if;
  end if;
  if p_direction = 'outbound' then
    select id into m from messages
      where conversation_id = c and direction = 'outbound' and body = p_body
        and abs(extract(epoch from sent_at - p_sent_at)) < 900
      limit 1;
    if found then
      update messages set unipile_message_id = coalesce(unipile_message_id, p_provider_message_id) where id = m;
      return query select c, m, false, false;
      return;
    end if;
  end if;

  if p_direction = 'inbound' and p_lead is not null then
    -- a reply: the lead was already in one of our campaigns when they wrote
    reply := exists (select 1 from enrollments e where e.lead_id = p_lead and e.created_at <= p_sent_at);
    -- and nobody has answered or closed the thread since
    fresh := reply and (handled is null or handled < p_sent_at);
  end if;

  insert into messages (conversation_id, unipile_message_id, direction, body, subject, sender_name, sent_at, raw, ai_status)
  values (c, p_provider_message_id, p_direction, p_body, nullif(p_subject, ''), p_sender_name, p_sent_at, p_raw,
          case when p_direction = 'inbound' then (case when fresh then 'pending' else 'skipped' end) end)
  on conflict (unipile_message_id) do nothing
  returning id into m;
  if m is null then
    select id into m from messages where unipile_message_id = p_provider_message_id;
    return query select c, m, false, false;
    return;
  end if;

  update conversations set
    last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
    preview = case when p_sent_at >= coalesce(last_at, p_sent_at) or preview is null then left(p_body, 280) else preview end
  where id = c;

  if reply then
    update conversations set
      last_inbound_at = greatest(coalesce(last_inbound_at, p_sent_at), p_sent_at)
    where id = c;
    if fresh then
      update conversations set needs_reply = true, handled_at = null, handled_by = null where id = c;
    end if;
    update enrollments set status = 'stopped', stop_reason = 'replied'
      where lead_id = p_lead and status in ('active', 'waiting');
    update leads set last_touched_at = greatest(coalesce(last_touched_at, p_sent_at), p_sent_at) where id = p_lead;
    insert into events (type, lead_id, campaign_id, sender_id, payload)
      values ('reply.received', p_lead, camp, p_sender, jsonb_build_object('conversation_id', c, 'channel', p_channel, 'message_id', m, 'late', not fresh));
  elsif p_direction = 'outbound' and not p_from_outto then
    update conversations set needs_reply = false, handled_at = greatest(coalesce(handled_at, p_sent_at), p_sent_at)
      where id = c and coalesce(last_inbound_at, '-infinity'::timestamptz) <= p_sent_at;
    -- a send we couldn't confirm turned out to have gone through
    update drafts set status = 'sent', error = null
      where conversation_id = c and kind = 'reply' and status = 'failed' and btrim(body) = btrim(p_body);
    update drafts set status = 'discarded', error = 'Answered outside Outto'
      where conversation_id = c and kind = 'reply' and status in ('pending_generation', 'awaiting_review', 'failed')
        and created_at <= p_sent_at;
    -- someone messaged the lead themselves: stop the automated sequence so it doesn't talk over them,
    -- unless Outto was sending to this lead at the time (its own send echoed back before it was recorded)
    if p_lead is not null and not exists (
      select 1 from tasks t join enrollments e2 on e2.id = t.enrollment_id
      where e2.lead_id = p_lead and t.action in ('message', 'email', 'invite')
        and (t.status = 'claimed' or t.done_at >= p_sent_at - interval '15 minutes')
    ) then
      update enrollments set status = 'stopped', stop_reason = 'manual_message'
        where lead_id = p_lead and status in ('active', 'waiting') and created_at <= p_sent_at;
    end if;
  end if;

  return query select c, m, true, fresh;
end $$;
revoke execute on function public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean) to service_role;
