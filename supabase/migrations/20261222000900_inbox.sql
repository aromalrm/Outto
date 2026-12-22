-- Phase 4: inbox sync, stop-on-reply and the inbound AI queue.

alter table public.sender_accounts add column if not exists inbox_synced_at timestamptz;

alter table public.conversations
  add column if not exists last_inbound_at timestamptz,
  add column if not exists preview text,
  add column if not exists sentiment_reason text,
  add column if not exists handled_at timestamptz,
  add column if not exists handled_by uuid references public.users (id);
create index if not exists conversations_lead_idx on public.conversations (lead_id);
create index if not exists conversations_sender_idx on public.conversations (sender_id, last_message_at desc);
create index if not exists conversations_campaign_idx on public.conversations (campaign_id, last_message_at desc);

alter table public.messages
  add column if not exists subject text,
  add column if not exists sender_name text,
  -- inbound only: pending -> done | skipped | failed (sentiment + reply draft)
  add column if not exists ai_status text check (ai_status in ('pending', 'done', 'skipped', 'failed')),
  add column if not exists ai_attempts int not null default 0,
  add column if not exists ai_leased_at timestamptz,
  add column if not exists ai_error text;
create index if not exists messages_thread on public.messages (conversation_id, sent_at);
create index if not exists messages_ai_pending on public.messages (sent_at) where ai_status = 'pending';

-- at most one live reply draft per conversation
create unique index if not exists drafts_one_live_reply on public.drafts (conversation_id)
  where kind = 'reply' and status in ('pending_generation', 'awaiting_review', 'approved', 'sending');

/*
 * Records one LinkedIn or email message for a lead, idempotently.
 * - dedupes by Unipile message id, and an outbound echo of our own send by text within 15 minutes
 * - inbound: marks the conversation as needing a reply, queues it for sentiment and a reply draft,
 *   and stops the lead's live sequence (any reply on any channel)
 * - outbound sent outside Outto (LinkedIn app, Gmail): the conversation counts as answered
 */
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
returns table (conversation_id uuid, message_id uuid, inserted boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  c uuid;
  m uuid;
  camp uuid;
  last_at timestamptz;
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
  returning id, last_message_at into c, last_at;

  if p_provider_message_id is not null then
    select id into m from messages where unipile_message_id = p_provider_message_id;
    if found then
      return query select c, m, false;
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
      return query select c, m, false;
      return;
    end if;
  end if;

  insert into messages (conversation_id, unipile_message_id, direction, body, subject, sender_name, sent_at, raw, ai_status)
  values (c, p_provider_message_id, p_direction, p_body, nullif(p_subject, ''), p_sender_name, p_sent_at, p_raw,
          case when p_direction = 'inbound' then 'pending' end)
  on conflict (unipile_message_id) do nothing
  returning id into m;
  if m is null then
    select id into m from messages where unipile_message_id = p_provider_message_id;
    return query select c, m, false;
    return;
  end if;

  update conversations set
    last_message_at = greatest(coalesce(last_message_at, p_sent_at), p_sent_at),
    preview = case when p_sent_at >= coalesce(last_at, p_sent_at) or preview is null then left(p_body, 280) else preview end
  where id = c;

  if p_direction = 'inbound' then
    update conversations set
      needs_reply = true,
      handled_at = null,
      handled_by = null,
      last_inbound_at = greatest(coalesce(last_inbound_at, p_sent_at), p_sent_at)
    where id = c;
    if p_lead is not null then
      update enrollments set status = 'stopped', stop_reason = 'replied'
        where lead_id = p_lead and status in ('active', 'waiting');
      update leads set last_touched_at = greatest(coalesce(last_touched_at, p_sent_at), p_sent_at) where id = p_lead;
    end if;
    insert into events (type, lead_id, campaign_id, sender_id, payload)
      values ('reply.received', p_lead, camp, p_sender, jsonb_build_object('conversation_id', c, 'channel', p_channel, 'message_id', m));
  elsif not p_from_outto then
    update conversations set needs_reply = false, handled_at = now()
      where id = c and coalesce(last_inbound_at, '-infinity'::timestamptz) <= p_sent_at;
    update drafts set status = 'discarded', error = 'Answered outside Outto'
      where conversation_id = c and kind = 'reply' and status in ('pending_generation', 'awaiting_review')
        and created_at <= p_sent_at;
  end if;

  return query select c, m, true;
end $$;
revoke execute on function public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean) to service_role;

/* Hands out inbound messages waiting for sentiment and a reply draft, with a 5-minute lease. */
create or replace function public.claim_pending_inbound(p_limit int)
returns table (id uuid, conversation_id uuid, ai_attempts int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query
  with picked as (
    select m.id from messages m
    where m.ai_status = 'pending' and (m.ai_leased_at is null or m.ai_leased_at < now() - interval '5 minutes')
    order by m.sent_at
    limit p_limit
    for update skip locked
  )
  update messages m set ai_leased_at = now(), ai_attempts = m.ai_attempts + 1
  from picked where m.id = picked.id
  returning m.id, m.conversation_id, m.ai_attempts;
end $$;
revoke execute on function public.claim_pending_inbound(int) from public, anon, authenticated;
grant execute on function public.claim_pending_inbound(int) to service_role;
