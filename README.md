# Outto

Internal outbound tool: LinkedIn and email campaigns with AI drafts, human approval and one inbox.

- Spec: [`docs/outto-spec.md`](docs/outto-spec.md) (v1.0, locked)
- Reference research: [`docs/needle-reference-spec.md`](docs/needle-reference-spec.md)

## Stack
Next.js 16 (App Router, Cache Components) · Supabase (Postgres, Auth, RLS) · Unipile (LinkedIn and email) · Claude · Vercel

## Setup
1. `pnpm install`
2. Copy `.env.example` to `.env.local` and fill in the Supabase, Unipile and `ANTHROPIC_API_KEY` values (create a key in the Claude Console).
3. Apply the schema: `supabase db push` (or run `supabase/migrations/*.sql` in order in the SQL editor).
   Already applied to the Supabase project **Outto** (`kmrqqlwqbwvlsyfyplyi`, ap-south-1).
4. In Supabase Auth, enable Email (magic link) and Google. Add `<app-url>/auth/callback` to the redirect URLs.
5. `pnpm dev`

## Scheduler
`vercel.json` runs `POST /api/cron/tick`, `/api/cron/drafts`, `/api/cron/inbox` and `/api/cron/hubspot` every 15 minutes, the most often the Hobby plan allows (Hobby also starts each run at a random point in a 15-minute window). Each tick keeps working for about 4 minutes, giving every sender another turn whenever the gap between its actions allows, so a sender still reaches its daily caps. On Pro you can set the tick and drafts schedules to every minute and the other two to every 5 minutes.
Set `CRON_SECRET` in the Vercel project; Vercel sends it as a bearer token. Each tick:

1. fails sends that were interrupted mid-flight (never retried, to avoid double sends)
2. syncs new LinkedIn connections, hourly per sender
3. moves due leads through their sequence: drafts for messages, tasks for views and plain invites.
   When a wait ends within 24 hours and leads straight into a message, the draft is written ahead so it can be reviewed in time; it still sends no earlier than the step is due
4. turns approved drafts into tasks
5. runs at most one task per sender, inside its sending window, within daily/weekly caps, warm-up and the random gap

A message or email whose send times out or gets a server error from Unipile is not retried: it may have gone out, so the lead's sequence stops ("Send interrupted") and the draft says to check LinkedIn or the mailbox. Sends that Unipile refused, and invites, retry with backoff. Suppressing someone (by lead, email, LinkedIn URL or domain) stops their live sequences right away, and every send checks suppressions once more just before it goes out.

Run one tick by hand (locally or against a deployment):

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/tick
```

The drafts job writes pending AI drafts with Claude (a few at a time, three tries, then the draft shows as failed in Approvals with a retry). It needs `ANTHROPIC_API_KEY`. Drafts use a mid-tier Claude model (`claude-sonnet-5-6`, set in `src/lib/ai/claude.ts`) at medium effort, with server-side fallback when a request is declined.

Before writing, the job reads the lead's LinkedIn profile and recent posts if the stored copy is over 14 days old. Each read counts as a profile view for the lead's LinkedIn sender: it happens only inside that sender's sending window, after the gap between actions, and within its daily profile-view limit, and it shows in the sender's usage. If a read has to wait and the step isn't due for a while, the draft waits for it; otherwise Claude writes from what's stored.

Follow-up emails that reply in a thread keep the thread's subject ("Re: …"); Claude writes only the body. A fixed Subject on an AI email step is used as is; leave it empty to let Claude write one.

## Inbox
Replies reach Outto two ways: Unipile webhooks (instant) and a sync every 15 minutes that pulls each sender's recent LinkedIn chats and emails, in case a webhook is missed. To turn on the webhooks, set `UNIPILE_WEBHOOK_SECRET` and `NEXT_PUBLIC_APP_URL` (the public https address), then click **Settings → Inbox webhooks → Connect** as an admin. Only conversations with leads in Outto are kept; group chats and other mail are ignored.

When a lead replies on any channel:
1. Their live sequence stops.
2. A mid-tier Claude model (`claude-sonnet-5-6`) labels the reply: interested, neutral, not interested, out of office or opt-out, with a one-line reason. You can change the label in the thread.
3. Opt-out adds a suppression and closes the thread. Out of office closes the thread with no draft.
4. The first interested reply in a thread posts to Slack if `SLACK_WEBHOOK_URL` is set (an incoming webhook), with a link to the thread.
5. The top Claude model (`claude-opus-5-6`) drafts a reply for review. Opus 5.6 requires 30-day data retention on the Anthropic organization; with zero data retention, change `REPLY_MODEL` in `src/lib/ai/claude.ts` to `claude-opus-5-5`.

Only messages a lead sends after joining a campaign count as replies. Older chat and mail history that the first sync pulls in is stored, but it doesn't stop sequences or show in the inbox. A reply that arrives late, older than the last time the thread was answered or marked done, still stops the sequence but doesn't reopen the thread.

If a send fails in a way where it might still have gone out (a timeout or lost connection, not a refusal from Unipile), the reply is marked "may have been sent" and Outto asks before sending it again. When the next sync finds the message in LinkedIn or the mailbox, the reply is marked sent.

Replies are approved in the inbox and sent right away through the thread's sender: LinkedIn in the same chat, email in the same thread with "Re:". Answering a lead directly in LinkedIn or Gmail marks the thread as answered and drops the waiting draft. Messaging a lead yourself outside Outto, even before they reply, also stops their sequence, so automated follow-ups don't talk over you.

The first person to sign in becomes the admin. Everyone after that needs an invite (Settings → Team).

## HubSpot
Set `HUBSPOT_ACCESS_TOKEN` (a private app token with contacts, companies, deals and notes read/write), then turn on sync as an admin in **Settings → HubSpot**.

- **Before enrolling:** with sync on, adding a list to a campaign first checks HubSpot. Customers (contact or company lifecycle stage) and people with an open deal (an associated deal that isn't closed, or the opportunity stage) are suppressed and skipped. If HubSpot can't be reached, nobody is added. **Leads → Check HubSpot** runs the same check by hand.
- **Activity:** invites, LinkedIn messages and emails sent, replies received and sent, and meetings booked are logged on the contact as notes or emails, about every 15 minutes. A contact is found by email, or created if there is none. Leads with no email are skipped unless you turn on "log LinkedIn leads without an email": then they are matched by name and company, and a contact is created only when nothing matches. When several contacts share the name, the lead is skipped rather than guessed. Failures retry with backoff; **Retry failed** sends them again.
- **Interested:** labelling a reply interested sets the contact's lead status (default In progress), but only from an empty, New, Open, Attempted to contact or Bad timing status, so a rep's progress is never undone. It can also create a deal in the pipeline and stage you choose; if the contact already has an open deal, Outto links that one instead.

## Meetings
Mark a thread booked in the inbox, or let Calendly or Cal.com do it. Set `BOOKING_WEBHOOK_SECRET` (16+ characters), then:

- **Cal.com:** Settings → Developer → Webhooks → New. Subscriber URL `https://<app>/api/webhooks/cal-com`, secret `BOOKING_WEBHOOK_SECRET`, events Booking created, rescheduled and cancelled.
- **Calendly** has no webhook screen; create one with its API (paid plan, personal access token from Integrations → API & webhooks). Look up your organization with `GET https://api.calendly.com/users/me` (`current_organization`), then:

```bash
curl -X POST https://api.calendly.com/webhook_subscriptions \
  -H "Authorization: Bearer $CALENDLY_TOKEN" -H "Content-Type: application/json" \
  -d '{"url":"https://<app>/api/webhooks/calendly","events":["invitee.created","invitee.canceled"],"organization":"<current_organization>","scope":"organization","signing_key":"<BOOKING_WEBHOOK_SECRET>"}'
```

The URLs are also shown in **Settings**. When an attendee's email matches a lead, Outto marks them booked, stops their sequence and logs it to HubSpot. Reschedules replace the earlier booking without logging a second meeting; cancellations clear the tag if nothing else is booked, and a cancelled booking stays cancelled even if its webhook arrives again. Marking a thread booked by hand also stops the lead's sequence.

## Analytics
**Analytics** shows team totals for 7, 30 or 90 days; per campaign, invite acceptance and reply, interested and meeting rates of the people contacted; per step, how many reached it and where they stopped; and per sender, today's usage against the daily cap. Out-of-office auto-replies aren't counted as replies; opt-outs are. For wait and branch steps, "reached" is estimated from position.

## API and MCP
Create a key in **Settings → API keys** (shown once; revoke any time). A key acts as the person who made it, as long as they're an active member, and needs `SUPABASE_SECRET_KEY` on the server.

- **REST:** `/api/v1`, with `Authorization: Bearer outto_sk_…`. Responses are `{ "data": … }`; errors are `{ "error": { "message", "issues"? } }` with 401, 404, 405 or 422. The OpenAPI document is at `/api/v1/openapi.json`.
- **MCP:** `/api/mcp` (Streamable HTTP, stateless) with the same bearer key, e.g. `claude mcp add --transport http outto https://<app>/api/mcp --header "Authorization: Bearer outto_sk_…"`. OAuth isn't supported yet, so clients that only do OAuth (like claude.ai connectors) can't connect.
- **What agents can do:** read leads, lists, suppressions, campaigns, senders, drafts, the inbox and analytics; add leads, add to lists, suppress, enrich with Apollo or Clay, check HubSpot; create and edit campaigns and their steps, enroll lists, launch and pause; rewrite or discard drafts; draft replies, label threads, mark them done or booked.
- **What they can't:** approve or send any message (a person does that in Outto), or change settings, members, senders or keys.

Both are built from one list of operations in `src/lib/agent/ops.ts`; add an operation there and it appears in REST, OpenAPI and MCP.

## Clay
An admin adds a **Clay subroutine** in **Settings**: a Clay table whose source is a webhook (paste its URL and, if set, its auth token; both are kept in Supabase Vault). From **Leads**, select people and pick **Send to Clay…** (or use the API/MCP). Outto posts each lead as a row with `outto_lead_id`, `callback_url` and its name, title, email, LinkedIn URL, location and company. End the table with an **HTTP API** column that POSTs the row as JSON to the `callback_url` column, including `outto_lead_id`. Returned columns fill blank email, title, location, LinkedIn URL and name fields; everything else is saved in the lead's properties (usable as `{{variables}}`), and values for fields already set are kept as `clay_<field>`. A callback URL only accepts leads from its run and expires after 30 days.

## Status
| Phase | Scope | State |
|---|---|---|
| P0 | App, design system, landing, sign-in, onboarding, schema and RLS, invites, Unipile sender connect and health | Built |
| P1 | Leads: lists, CSV import, LinkedIn/Sales Nav search import, suppressions, Apollo enrichment, HubSpot duplicate check | Built (LinkedIn search, Apollo and HubSpot not yet run against live accounts) |
| P2 | Campaigns: brief, sequence builder with preview, enrollment, launch/pause, scheduler with limits and warm-up, basic approvals | Built (scheduler not yet run against live Unipile accounts) |
| P3 | AI drafts from profile, posts, company and brief; approval queue with shortcuts; 24h draft-ahead; AI previews in the builder | Built (Claude and Unipile profile/posts not yet run with live keys) |
| P4 | Inbox: Unipile webhooks and sync, stop-on-reply, sentiment, opt-out suppression, reply drafts, Slack alerts | Built (not yet run against live Unipile, Claude or Slack) |
| P5 | HubSpot check before enrollment (customers, open deals), activity sync, lead status and deals; Calendly / Cal.com bookings; analytics | Built (HubSpot, Calendly and Cal.com not yet run against live accounts) |
| P6 | API keys, REST API with OpenAPI, MCP server, Clay subroutines | Built (Clay not yet run against a live table; MCP tested in-process only) |
