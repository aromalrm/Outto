# Outto: product spec (draft v0.2)

Outto is an internal outbound tool for a small GTM team, modeled on the core of needle.app (see `needle-reference-spec.md`). The dashboard comes first. LinkedIn and email go out through Unipile. Every AI message is approved by a person before it sends.

## 1. Decisions (from the interview)

| Area | Decision |
|---|---|
| Product type | Internal GTM tool. One workspace, no billing. |
| Users | Small team, 3–10 users |
| Primary interface | Dashboard. MCP / REST in phase 2, on a clean service layer. |
| Channels | LinkedIn and email (Gmail / Outlook) |
| Execution | Unipile for LinkedIn and email: auth, actions, inbox, webhooks |
| Lead sources | LinkedIn search via Unipile, CSV import, Apollo / Clay enrichment |
| Sequencer | Linear steps with simple branches |
| AI sending | Every message approved by a person |
| AI context | Profile and recent posts, company data, campaign brief and ICP |
| Inbox | Unified inbox, AI sentiment, AI reply drafts, Slack alerts |
| CRM | HubSpot (sync and suppression) |
| Stack | Next.js (App Router) + Supabase + Vercel. Claude for AI. |
| Timeline | No deadline. Phased. |
| Meetings | Calendly / Cal.com webhook marks a lead Booked when the booking email matches |
| Email senders | Main work mailboxes (Google Workspace / Outlook). Low volume, no cold domains. |
| Visibility | Everyone sees everything. Anyone can approve or reply for any sender. |
| Limits | Defaults in 4.1 confirmed |
| AI models | Mid-tier Claude for first-touch drafts and sentiment, top-tier Claude for reply drafts |
| Design | Style of boat.dev (fonts, landing page, onboarding), black and white only. Details pending (see 7). |

## 2. Users and roles

| Role | Can |
|---|---|
| Admin | Everything, plus integrations, users, global limits |
| Member | Sees and acts on all senders, campaigns, approvals and inbox. Cannot manage integrations or users. |

Auth: Supabase email magic link or Google SSO, invite-only.

## 3. Data model (Postgres / Supabase)

| Table | Key columns |
|---|---|
| `users` | id, email, name, role |
| `sender_accounts` | id, owner_user_id, channel (linkedin\|email), unipile_account_id, provider (classic\|sales_nav\|gmail\|outlook), status (ok\|needs_reauth\|paused), limits JSON, warmup_started_at, timezone, sending_window |
| `companies` | id, domain, name, linkedin_url, size, industry, funding, enrichment JSON, hubspot_id |
| `leads` | id, company_id, full_name, title, linkedin_url, linkedin_provider_id, email, email_status, location, timezone, profile JSON, recent_posts JSON, source (search\|csv\|apollo\|clay), hubspot_id, owner_user_id |
| `lead_lists` / `lead_list_members` | named lists, many-to-many |
| `campaigns` | id, name, owner, status (draft\|active\|paused\|archived), brief (offer, ICP, value prop, angle, CTA), sender_ids[], sending_window, settings |
| `campaign_steps` | id, campaign_id, order, type, channel, config JSON (template / AI prompt, wait days, branch rule) |
| `enrollments` | id, campaign_id, lead_id, sender_id, current_step, status (active\|waiting\|completed\|stopped\|failed), next_run_at, stop_reason |
| `drafts` | id, enrollment_id \| conversation_id, kind (step\|reply), body, subject, ai_context_snapshot, status (awaiting_review\|approved\|sending\|sent\|failed\|discarded), reviewed_by |
| `tasks` | id, enrollment_id, sender_id, action, payload, run_at, attempts, status, error |
| `conversations` / `messages` | Unipile chat or thread id, lead_id, sender_id, channel, direction, body, sent_at, sentiment |
| `suppressions` | lead_id \| email \| domain \| linkedin_url, reason, source, expires_at |
| `events` | append-only log: type, lead, campaign, sender, payload |
| `integrations` | hubspot, slack, apollo, clay settings and tokens (encrypted) |

## 4. Features

### 4.1 Senders
- Connect LinkedIn and Gmail / Outlook through Unipile's hosted auth link.
- Health: status, re-auth prompt, and limits used today, shown as "18 / 25 invites".
- Default limits (editable down, admin can raise):

| Action | Daily | Weekly | Warm-up |
|---|---|---|---|
| LinkedIn invites | 20 | 100 | Start at 5/day, +3/day |
| LinkedIn messages | 50 | — | Start at 15, +5/day |
| Profile views | 80 | — | — |
| Email sends per mailbox | 40 | — | Start at 10, +5/day |

- Sending window Mon–Fri, 09:00–17:30 in the sender's timezone, with a random gap of 45–180s between actions.

### 4.2 Leads
- **LinkedIn search:** paste a Sales Nav or Classic search URL, or use a filter form. Unipile pages the results into a list.
- **CSV import:** column mapping, dedupe on LinkedIn URL and email, preview.
- **Enrichment:** Apollo (email, phone, company firmographics) and Clay (on-demand per list). Profile and recent posts are fetched via Unipile when needed.
- **Table:** filters, list membership, status, last touch, suppression badge.
- **Dedupe and suppression** on import and enrollment: existing HubSpot customers and open deals, already in an active campaign, contacted in the last 30 days, manual list, opt-outs.

### 4.3 Campaigns
- Brief: offer, ICP, value prop, angle, CTA, tone. Feeds all AI steps.
- Senders: one or more, with leads round-robined across them.
- Step types:

| Step | Channel | Notes |
|---|---|---|
| View profile | LinkedIn | warm touch |
| Connection invite | LinkedIn | optional note (≤300 chars) |
| Wait until connected | LinkedIn | timeout N days → branch "not connected" |
| Message | LinkedIn | template or AI |
| Email | Email | subject and body, template or AI, threaded follow-ups |
| Wait | — | N days |
| Branch | — | if connected / not connected; if has email / no email |

- Global rule: any reply on any channel stops the enrollment and goes to the inbox.
- Message content: a template with `{{variables}}`, or an AI prompt. Both go through the approval queue.
- Preview the rendered or AI message for any lead before launch.

### 4.4 Approval queue
- Drafts are generated ahead of time (default 24h before the step is due).
- Batch view: lead context on the left, editable message on the right. Keyboard shortcuts: approve, edit, regenerate, discard, skip lead.
- Approved drafts send at the next slot in the window, within limits.
- Bulk approve per campaign.

### 4.5 Inbox
- Unified LinkedIn and email threads via Unipile webhooks and sync, linked to lead, campaign and sender.
- Sentiment from Claude: interested, neutral, not interested, OOO, or opt-out. Opt-out triggers auto-suppression.
- Filters: needs reply, interested, by sender, by campaign.
- An AI reply draft is created for each new inbound message, then approved and sent.
- Slack alert on an interested reply, with a link into Outto.

### 4.6 HubSpot
- Before enrollment: check contact and company. Suppress if lifecycle = customer or there is an open deal.
- On send or reply: upsert the contact and log an activity (LinkedIn as a note, email as an email engagement).
- On an interested reply: set lead status and optionally create a deal (configurable).

### 4.7 Analytics
- Per campaign: enrolled, invites sent, accepted %, messages sent, replies %, interested %, and meetings (manual tag).
- Per sender: activity versus limits, acceptance rate.
- Per step: drop-off.

## 5. Architecture

```
Next.js (Vercel) ── UI + server actions + route handlers
   │
   ├── Supabase Postgres (data, RLS), Auth, Storage (CSV)
   ├── Scheduler: Vercel Schedule (every minute) → picks due tasks per sender
   │      → Vercel Queues topic "send" → worker executes via Unipile
   ├── Draft generator: Workflow / queue job → Claude (AI SDK) → drafts
   ├── Webhooks in: Unipile (messages, invites accepted, account status), HubSpot
   └── Out: Slack incoming webhook, HubSpot API
```

- **Idempotency:** each task has a unique key, and Unipile calls are keyed to avoid double-sends.
- **Limits:** a per-sender token bucket checked in the DB transaction that claims the task.
- **Secrets:** API keys in Vercel env. Per-integration tokens encrypted in the DB.
- **Service layer:** `lib/services/*` is pure functions used by the UI now and by REST / MCP later.

## 6. Phases

| Phase | Scope |
|---|---|
| **P0 Foundation** | Next.js app, Supabase schema and RLS, auth and invites, design system, Unipile sender connect and health |
| **P1 Leads** | CSV import, LinkedIn search import, lists, Apollo enrichment, suppressions, HubSpot dedupe check |
| **P2 Campaigns** | Brief, linear builder plus branches, enrollment, scheduler and limits, templates |
| **P3 AI + approvals** | Claude drafting with context, approval queue, previews |
| **P4 Inbox** | Unipile message sync, unified inbox, sentiment, reply drafts, Slack alerts, stop-on-reply |
| **P5 HubSpot + analytics** | Activity logging, deal creation, dashboards |
| **P6 Agent layer** | REST API + MCP server on the service layer, Clay subroutines |

## 7. Design (pending)

- Reference: https://boat.dev for fonts, landing page and onboarding style.
- Palette: black and white only. Greys allowed for borders and muted text (to confirm).
- Status: boat.dev is blocked by this session's network allowlist, so it hasn't been studied yet.
