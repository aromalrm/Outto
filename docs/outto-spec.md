# Outto: product spec (v1.0, locked 2026-12-21)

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
| Design | boat.dev style (fonts, landing page, sign-in, onboarding) in black, white and greys. See section 7. |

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
| **P5 HubSpot + analytics** | Activity logging, deal creation, dashboards (built) |
| **P6 Agent layer** | REST API + MCP server on the service layer, Clay subroutines (built) |

## 7. Design system (boat.dev style, monochrome)

Studied from boat.dev on 2026-12-21: its HTML, CSS and screenshots of home, pricing and sign-in. We use the same type system and layout language, but original art and copy, in monochrome.

### 7.1 Type

| Role | Font | Use |
|---|---|---|
| Display | **Funnel Display** 400/500, tracking -0.02em (-0.03em at the largest sizes) | Headlines, section titles, page titles |
| Text | **Inter** 400/500 | Body, UI, tables, buttons |
| Code / data | **IBM Plex Mono** 400/500 | Numbers, stats, limits ("18 / 25"), IDs, timestamps, small labels |
| Pixel label | A bitmap or pixel mono at 10px bold (boat uses a custom "Plex Art"; we use a free pixel font) | Tiny labels inside the pixel-art scenes |

All three main fonts are free on Google Fonts and load through `next/font`.

### 7.2 Color

| Token | Value | Use |
|---|---|---|
| `--ink` | `#060606` | Text, primary buttons, active tab, pixel art |
| `--paper` | `#fefefe` | Background |
| `--fill` | `#f2f2f2` | Inputs, secondary buttons, tab bar, demo panels |
| `--line` | `#e0e0e0` | Hairline dividers, table rules |
| `--muted` | `#9e9e9e` / `#6b6b6b` | Secondary text, placeholders |

There is no accent color. Status is shown with weight, filled versus outlined badges, and mono labels (e.g. `INTERESTED` as a filled ink badge, `NEUTRAL` as an outlined badge).

### 7.3 Shape and components
- **Radius 0** everywhere: square buttons, inputs, cards and tabs. Only avatars and dots are round.
- Primary button: an ink fill with paper text, optional trailing arrow (`Dashboard ->`). Secondary button: a `--fill` background with no border.
- Links are underlined text, with a trailing arrow on "see more" style links.
- Inputs are flat `--fill` blocks with no border and a placeholder like "e.g. you@company.com".
- Segmented tabs: a grey bar with the active segment in ink (boat's macOS / Linux / Windows switch).
- Tables: no outer border, hairline row rules, a rank or number column, and right-aligned mono numbers. The highlighted row is in bold ink with a small pixel icon (boat's benchmark table).
- Cards: an image or illustration on top, a caption bar below (label on the left, action link with an icon on the right), then a display-font title and short body.
- Dense but airy: a 12-column grid, about 1200px content width, generous section spacing, and full-bleed grey bands for alternating sections.

### 7.4 Illustration
- Original **B&W dithered pixel-art scenes** in the same technique, never boat's art. Proposed theme: paper planes or messages flying over a pixel horizon, or a lighthouse sending signals (outreach). Open to change.
- The hero scene is full-bleed under the headline and dithers into white at the bottom.
- Small scenes in the feature cards each show a tiny product moment: a queue of drafts, an inbox, a sequence.

### 7.5 Landing page (`/`, full marketing-style)
1. **Nav:** logo on the left; Docs, Changelog and Sign in links plus a `Dashboard ->` button on the right. The nav sits over the hero art.
2. **Hero:** a Funnel Display H1 of about 64px over two lines (e.g. "Outbound that sounds like you, at team scale"), a two-line subhead, a mono command / CTA block, a sign-in button, and a pixel-art scene below.
3. **Three feature cards:** Find leads · Write with AI, approve every message · One inbox for LinkedIn and email.
4. **"How it works" interactive demo:** a split panel in the boat "Step 1 of 3" style. A grey panel on the left with steps and a `Run` button; an ink pixel panel on the right animating the campaign (build list → draft → approve → send), with a mono status bar.
5. **Stats or table band** (grey): a sample campaign funnel table with right-aligned mono numbers.
6. **Safety section:** limits, warm-up, suppressions, shown as a mono meter ("Invites today 18 / 20").
7. **Final CTA:** "Set sail"-style closer with its own copy, plus a pixel scene.
8. **Footer:** minimal links.

### 7.6 Sign-in (`/sign-in`)
- Centered column about 384px wide: logo, "Sign in to Outto" in Funnel Display, then `Continue with Google` (ink primary), an "or" divider, an email input, and `Continue with email` (magic link, grey).
- A muted footnote below. Invite-only: unknown emails see "Ask an admin for an invite".

### 7.7 Onboarding wizard (first sign-in)
The layout follows boat's demo panel: steps on the left, a pixel illustration on the right, "Step N of 4" in mono at the top, and `Skip for now` as a link.

| Step | Content |
|---|---|
| 1 Profile | Name, timezone, role (admin set) |
| 2 Connect LinkedIn | Unipile hosted link → status check → shows daily limits and the warm-up plan |
| 3 Connect mailbox | Gmail / Outlook via Unipile → signature import |
| 4 Integrations and first leads | Slack alerts (admin), HubSpot status, import a CSV or paste a Sales Nav URL |

When done, the user lands on the dashboard with a "Create your first campaign ->" prompt.

### 7.8 App shell (dashboard)
- Left sidebar: Home, Leads, Campaigns, Approvals (count), Inbox (count), Senders, Settings. Inter 14px, active item in ink and bold.
- Page header in Funnel Display at 28–32px. Dense tables in Inter 13–14px with mono numbers.
- Same tokens and radius 0. Light mode only (white base), per the B&W direction.

## 8. Resolved
- Hero illustration: paper planes flying over a pixel horizon.
- Name: Outto. The logo is a bold wordmark where the "O" is an outlined pill (`src/components/ui/logo.tsx`); the app icon is a white pill on black.
