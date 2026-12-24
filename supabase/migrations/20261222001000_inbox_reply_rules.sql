/*
 * Which inbound messages count as replies.
 * - A message counts only if the lead was already in a campaign when it was sent. Older chat and
 *   mail history (pulled in by the first sync) is stored but doesn't stop sequences, reach the
 *   inbox, call Claude or post to Slack.
 * - A reply delivered late, older than the last time the thread was answered or marked done,
 *   stops the sequence but doesn't reopen the thread or get a draft.
 * - A reply draft whose send may have gone through ('failed') stays the one live draft, so it
 *   can't be sent twice alongside a new one. When the sync later sees our message, it is marked sent.
 */
drop index if exists public.drafts_one_live_reply;
create unique index drafts_one_live_reply on public.drafts (conversation_id)
  where kind = 'reply' and status in ('pending_generation', 'awaiting_review', 'failed', 'approved', 'sending');

drop function if exists public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean);

create function public.record_message(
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
  end if;

  return query select c, m, true, fresh;
end $$;
revoke execute on function public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.record_message(uuid, uuid, channel, text, text, text, text, text, timestamptz, text, jsonb, boolean) to service_role;
