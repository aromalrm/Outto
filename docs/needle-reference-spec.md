# Reference spec: needle.app

Research notes on needle.app, used as a reference for Outto. Read from needle.app (home, /pricing, /docs, /docs/agent-onboarding, /llms-full.txt) on 2026-12-21. Items marked **(unverified)** came from a partial read or conflict between pages.

## 1. Positioning

| Item | Value |
|---|---|
| Tagline | "The AI-native outbound engine" |
| Hero | "Find perfect leads, run outreach campaigns within minutes. All directly using your favourite agent." |
| Pricing line | "Pay per sender. Leads included." |
| Core idea | An AI agent (Claude, ChatGPT, Cursor, Gemini, n8n…) drives the product over MCP / REST. The dashboard offers the same functions. |
| Social proof | 400+ teams, Product Hunt 4.7/5 |
| Users | Sales teams, founders, recruiters, agencies, event teams, fundraising, competitor research |

## 2. Domain model

| Entity | Key fields / states |
|---|---|
| Workspace | Roles: owner, admin, member (unverified) |
| Connected account (sender) | LinkedIn (Classic / Sales Nav / Recruiter) or Instagram. Per-action hourly, daily and weekly limits. Warm-up. Connected through the dashboard only (hosted connect link). |
| Lead | Identity (LinkedIn URL, IG handle, email…), custom properties, timezone. Dedupe on identity. Bulk create up to 500 per call. |
| Campaign | `draft → active → paused → archived`. A sequence graph. |
| Sequence step | start/end, wait, action (message, invite, InMail, follow, like, comment…), condition (yes/no), wait-until (reply or accepted, with timeout) |
| Enrollment | `active, waiting, completed, stopped, failed`. A lead can be in only one active campaign at a time. |
| Task | Scheduled action from an enrollment step, run by a sender |
| Draft | AI message waiting for approval: `awaiting_review, sending, sent, failed, discarded` |
| Suppression | Reasons: unsubscribed, complained, existing_customer, not_interested, invalid_recipient, employee, manual, competitor. Some can't be bypassed. Cooldown default 30d (0–365). |
| Event | 70+ types (sent, accepted, replied, sentiment…). Feeds the webhooks. |
| Webhook | ≤5 per workspace, Standard Webhooks signing (`whsec_`), retries at 0 / 10m / 1h, at-least-once delivery |

## 3. Features

### 3.1 Lead sourcing (included, no credits)
- LinkedIn people, company, post and job search on Classic, Sales Nav and Recruiter. Filter IDs come from a lookup tool.
- Warm leads: people who reacted to or commented on posts.
- Instagram: followers, following, post likers and commenters.
- Places: businesses by category and city, Maps-style.
- CRM dedupe ("skipped 41 already in your CRM").

### 3.2 Messaging AI
- Compose: one message for one lead, grounded in profile, recent posts and comments, conversation history, lead properties, and **voice** (your past sent messages).
- Message steps can be a template or an AI prompt. An approval mode routes messages to Drafts.
- Preview a step or task for a specific lead.
- Reply sentiment: interested, neutral or not interested, judged 5 min after the last message.

### 3.3 Campaigns / sequencer
- Visual graph: action → wait N days → condition branch.
- Multi-channel inside one sequence.
- Sending window Mon–Fri 09–17 in the lead's timezone, plus up to 15 min jitter. A gap of 30–60s between sends (configurable 10–300s).
- Funnel analytics (Sent → Accepted → Replied → Booked) with AI insight suggestions and an "Apply" button.

### 3.4 Inbox
- Unified LinkedIn (incl. Sales Nav and Recruiter inboxes) and Instagram conversations.
- Reply prioritisation, draft replies, accept or decline invitations.

### 3.5 Safety
- Per-account caps that can be lowered or raised but never removed. Human-like cadence. Warm-up for new senders.
- Instagram example: shared cap of 10 actions/h and 100/day. Days 1–8 start at 20/day, +10/day. Minimum gaps of 30s, 10s for likes, 60s for posts. Auto-pause after 10 consecutive failures.
- Auto-suppression on opt-out phrases. Skips customers, open deals and recent contacts.

### 3.6 Platform
- REST `/api/v1` with Bearer `sk-ndl-…`, OpenAPI spec, 401 / 422 errors.
- MCP `/mcp/v1` with OAuth (dynamic client registration) or an API key. ~129 tools.
- Keyless demo MCP / REST: read-only, a few calls per IP per day.
- Agent onboarding tools: start → research ICP → find leads and draft campaign → connect LinkedIn → complete.
- CRM sync: Attio, HubSpot, Pipedrive. n8n.
- Scheduled "routines" (e.g. weekly outbound) run through the agent.

## 4. Channels

| Channel | Status |
|---|---|
| LinkedIn | Live |
| Instagram | Live |
| Email (Outlook / Gmail) | Marketing says live, docs show no email tools **(unverified)** |
| WhatsApp, SMS | Coming soon |

## 5. Pricing

| Plan | Price | Includes |
|---|---|---|
| Trial | $0 for 7 days, no card | 1 account, full product |
| Pro (1–15 accounts) | $69 per account per month (22% off yearly) | Unlimited campaigns and leads, safety and warm-up, inbox, API |
| Agency / Enterprise (15+) | Custom | White-label, client onboarding through a payment link, dedicated deployment |

## 6. Onboarding promise
"Connect the account, ask your agent for a list, launch. Most teams have a campaign running within 15 minutes."

## 7. Gaps to verify
- LinkedIn default limits and warm-up schedule
- Whether email is real
- Annual price
- CRM sync details
- Full webhook event list
