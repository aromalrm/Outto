# Outto: System Architecture (draft v0)

Status: draft for review · Reference product: Needle (needle.app) · Last updated: 2026-12-21

Outto is an agent-native outbound engine. Users connect their own LinkedIn (and later email and Instagram) accounts, build lead lists, and run multi-step campaigns. Every feature can be used three ways: in the web app, over a REST API, and as MCP tools for AI agents.

---

## 1. Goals and non-goals

| Goals (v1) | Non-goals (v1) |
|---|---|
| One engine reachable through the web app, `/api/v1` and `/mcp/v1`, all with the same behaviour | Our own contact database or data vendor |
| Safe sending: per-account caps, pacing, warm-up, suppressions | Bulk cold email infrastructure (domains, warm-up networks) |
| Multi-step sequences with branches, waits and reply detection | Native mobile apps |
| AI-written messages that a person can approve before they send | A full CRM; we sync to existing ones |
| Team workspaces, where each account's owner controls who can use it | |

## 2. Reference findings (Needle)

What we saw on Needle's live site and in its docs, and what Outto does with each.

| Area | Needle | Outto decision |
|---|---|---|
| Web framework | TanStack Start + Router + Query, Vite with Rolldown | **Same.** One full-stack TypeScript app |
| UI | Base UI, Tailwind v4 | **Same** |
| Hosting | Google Cloud (Google Frontend; Cloud Run likely) | **Cloud Run** for web and workers |
| One origin | Web app, `/api/v1` and `/mcp/v1` from one service | **Same** |
| API spec | OpenAPI 3.1 at `/api/v1/openapi` | **Same.** Generated from Zod schemas |
| Analytics | PostHog through their own domain (`/rly`) | **Same** |
| Payments | Stripe, priced per connected-account seat | **Same** |
| Webhooks | Standard Webhooks (HMAC-SHA256), retries at 10 minutes and 1 hour | **Same** |
| MCP auth | OAuth (app identity documents + RFC 7591) or API key | **Same** |
| Account connection | Browser extension reuses the logged-in session; also connect links | **Phase 2** (start with a provider's hosted auth) |

## 3. System overview

```mermaid
flowchart LR
  subgraph Clients
    UI[Web app]
    AG[AI agents / MCP clients]
    DEV[REST API clients]
    EXT[Browser extension]
  end

  subgraph Web["Cloud Run: web service"]
    SSR[TanStack Start SSR + server functions]
    REST["/api/v1 (REST + OpenAPI)"]
    MCP["/mcp/v1 (Streamable HTTP)"]
    SVC[Service layer]
  end

  subgraph Workers["Cloud Run: worker service"]
    SCH[Scheduler]
    DSP[Dispatcher + rate limiter]
    INB[Inbound processor]
    AI[AI jobs: compose, sentiment]
    WHK[Webhook sender]
    CRM[CRM sync]
  end

  PG[(Postgres: data + job queue)]
  OBJ[(Object storage: files, voice notes)]
  PROV[Channel providers: LinkedIn, Email, Instagram]
  LLM[Claude API]
  STRIPE[Stripe]
  PH[PostHog]

  UI --> SSR --> SVC
  AG --> MCP --> SVC
  DEV --> REST --> SVC
  EXT --> REST
  SVC --> PG
  SVC --> OBJ
  PG <--> SCH --> DSP --> PROV
  PROV -- inbound webhooks --> REST --> INB --> PG
  AI --> LLM
  WHK --> ExtURL[Customer webhook URLs]
  SVC --> STRIPE
  UI --> PH
```

**Core rule:** REST handlers, MCP tools and server functions are thin adapters over one service layer. Each operation has one Zod schema. The OpenAPI spec, the MCP tool definition and the TypeScript types are all generated from it, so the three surfaces never drift apart.

## 4. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | One language across web, API, workers and extension |
| Monorepo | pnpm workspaces + Turborepo | Shared packages, cached builds |
| Web framework | TanStack Start (React), TanStack Router, TanStack Query | Matches Needle; type-safe routes and server functions |
| UI | Base UI + Tailwind CSS v4 | Unstyled, accessible components |
| Validation | Zod | Single source for API, MCP and forms |
| Database | Postgres (Cloud SQL, or Neon to start) | Relational data, row locks for the scheduler |
| ORM | Drizzle | SQL-first, typed, light |
| Job queue | Graphile Worker (Postgres-backed) | No extra infrastructure; jobs commit in the same transaction as the data they act on. Add Redis only if load needs it |
| Auth | Better Auth (sessions, organisations, OAuth provider for MCP) + our own API keys | Self-hosted; covers OAuth 2.1 for MCP |
| MCP | `@modelcontextprotocol/sdk`, Streamable HTTP | Standard transport |
| AI | Claude API: a larger model for writing messages, a small fast model for sentiment and classification | Quality where it matters, low cost for high-volume jobs |
| Channels | Provider adapters behind one `ChannelProvider` interface (Section 7) | Swappable; isolates the riskiest dependency |
| Files | Google Cloud Storage | Attachments, voice notes, imports |
| Payments | Stripe Billing (per-seat subscription) | Matches the per-sender-account pricing model |
| Product analytics | PostHog, proxied through our own domain | Funnels, feature flags |
| Errors and tracing | Sentry + OpenTelemetry | Trace a task from scheduler to provider call |
| Hosting | Cloud Run (web service + worker service), Cloud Scheduler for timed jobs | Autoscaling; workers can run long |
| Extension (phase 2) | WXT (Manifest V3), Chrome + Safari | Connect accounts without sharing passwords |

## 5. Repository layout

```
outto/
├── apps/
│   ├── web/              # TanStack Start: UI, /api/v1, /mcp/v1, OAuth endpoints
│   ├── worker/           # Graphile Worker tasks: scheduler, dispatcher, inbound, AI, webhooks
│   └── extension/        # Phase 2: browser extension for connecting accounts
├── packages/
│   ├── core/             # Domain types, Zod schemas, service layer (no HTTP code)
│   ├── db/               # Drizzle schema, migrations, queries
│   ├── channels/         # ChannelProvider interface + LinkedIn / email / Instagram adapters
│   ├── engine/           # Sequence interpreter, rate limiter, sending-window maths
│   ├── ai/               # Prompts, compose, sentiment, message preview
│   ├── api-surface/      # Generates OpenAPI and MCP tool definitions from core schemas
│   └── ui/               # Shared Base UI + Tailwind components
└── docs/
```

## 6. Data model

All tables have `workspace_id`, and every query is scoped by it (Postgres row-level security as a backstop).

| Table | Key fields | Notes |
|---|---|---|
| `workspaces` | id, name, billing_workspace_id | Agency setups: one workspace can pay for others |
| `members` | workspace_id, user_id, role (owner/admin/member) | |
| `api_keys` | id, user_id, workspace_id, hash, prefix, last_used_at | Key format `sk-outto-…`; only the hash is stored |
| `connected_accounts` | id, owner_user_id, channel, provider_ref, status, sharing (all/selected), features (sales_nav, recruiter) | Status: active, paused, needs_reconnect, disconnected |
| `account_access` | account_id, user_id | Used when sharing is "selected" |
| `account_limits` | account_id, action, hourly, daily, weekly (overrides) | Defaults come from channel config |
| `leads` | id, name, company, title, email, timezone, properties (jsonb) | Unique per identity within a workspace |
| `lead_identities` | lead_id, channel, handle, channel_user_id, profile_url | One row per channel |
| `lead_properties` | workspace_id, key, type (text/number/bool/date), show_as_column | |
| `campaigns` | id, status (draft/active/paused/archived), window, gap_min/max, cooldown_days, bypass_reasons | |
| `campaign_versions` | campaign_id, version, graph (jsonb) | The sequence graph; enrollments stay on the version they started with |
| `enrollments` | id, campaign_id, lead_id, version, current_node_id, status, next_run_at, wait_until | Status: active, waiting, completed, stopped, skipped |
| `tasks` | id, enrollment_id, node_id, account_id, action, status, scheduled_for, payload, idempotency_key | One planned action |
| `drafts` | id, conversation_ref, account_id, lead_id, body, source (step/agent), status | Waiting for a person to approve |
| `conversations` / `messages` | account_id, lead_id, provider_ids, direction, body, sent_at, sentiment | The inbox |
| `suppressions` | workspace_id, kind (person/company_domain), value, reason | |
| `events` | id, workspace_id, type, actor_user_id, lead_id, campaign_id, account_id, data, occurred_at | Append-only; feeds the timeline, stats and webhooks |
| `usage_counters` | account_id, action, window_start, count | Rate-limiter state (Section 8) |
| `webhooks` / `webhook_deliveries` | url, secret, event_types, creator_user_id / attempt, status | |
| `files` | id, gcs_path, mime, size | |

## 7. Channel layer (riskiest part)

```ts
interface ChannelProvider {
  channel: 'linkedin' | 'email' | 'instagram'
  // Reads
  getProfile(account, identity): Promise<Profile>
  searchPeople(account, query): Promise<Page<Profile>>
  listConversations(account, cursor): Promise<Page<Conversation>>
  // Writes (every write goes through the dispatcher, never called directly)
  sendInvitation(account, identity, note?): Promise<ActionResult>
  sendMessage(account, target, body, attachments?): Promise<ActionResult>
  sendInMail(account, identity, subject, body): Promise<ActionResult>
  viewProfile(account, identity): Promise<ActionResult>
  // Lifecycle
  connect(params): Promise<ConnectResult>          // hosted auth, 2FA
  verifyWebhook(req): InboundEvent[]               // replies, accepted invites, status changes
}
```

| Option | Pros | Cons |
|---|---|---|
| **A. Unified provider API** (Unipile or similar) | Fast to ship; they handle sessions, 2FA and inbound webhooks | Per-account cost; dependence on a vendor |
| B. Our own session automation | Full control, lower marginal cost | Large ongoing maintenance; highest account-ban risk |
| C. Official APIs only | No terms-of-service risk | LinkedIn's official API does not allow this kind of messaging |

**Recommendation:** start with A, behind the interface above, so B can replace it later, one channel at a time. Add email (Gmail and Outlook OAuth) as the second channel. It uses official APIs, so it carries less risk.

> Compliance risk: LinkedIn's and Instagram's user agreements prohibit automated activity. Accounts can be restricted. Pricing, onboarding copy and the default limits must reflect that, and customers should accept that risk explicitly.

## 8. Sending engine

### 8.1 Flow

```mermaid
sequenceDiagram
  participant S as Scheduler (every 30s)
  participant DB as Postgres
  participant D as Dispatcher
  participant RL as Rate limiter
  participant AI as Compose
  participant P as Provider

  S->>DB: pick due enrollments (next_run_at <= now) FOR UPDATE SKIP LOCKED
  S->>DB: evaluate the graph node → create task or advance (wait / condition / end)
  D->>DB: claim the next task for each account (one at a time per account)
  D->>RL: reserve a slot (caps, min wait, campaign gap, sending window)
  alt slot denied
    RL-->>D: retry_at
    D->>DB: reschedule task
  else slot granted
    D->>DB: re-check suppressions + account status
    D->>AI: write the message (AI step) or render the template
    alt step needs approval
      D->>DB: create draft, task = held
    else
      D->>P: execute (idempotency key)
      P-->>D: result
      D->>DB: event + usage_counters + advance enrollment
    end
  end
```

### 8.2 Rules

| Rule | Implementation |
|---|---|
| One action at a time per account | Postgres advisory lock on `account_id` held while a task runs |
| Hourly/daily/weekly caps per action | Check `usage_counters` and increment it in the same transaction; defaults per channel, overrides in `account_limits`; caps can be lowered or raised but never removed |
| Shared cap (Instagram) | A pseudo-action `all_actions` counted alongside each action |
| Warm-up | Daily cap starts at 20 and rises 10 a day for 8 days after an account connects |
| Minimum wait between actions | Per account and action type; random gap within a range; `retry_at` returned to the caller |
| Campaign gap | Random 30–60s after each send, per campaign and account |
| Sending window | Evaluated in the lead's time zone (default Mon–Fri 09:00–17:00), plus up to 15 minutes of random spread |
| Auto-pause | After 10 failures in a row of the same action, set the account to paused and emit an event |
| Manual sends | Replies from the inbox and approved drafts skip the window and the campaign gap but still obey caps |
| Idempotency | `tasks.idempotency_key` sent to the provider; a retry never sends twice |

### 8.3 Sequence graph

Node types: `start`, `end`, `wait(duration)`, `action(type, account_id, template | ai_prompt, needs_approval)`, `condition(is_connected | property_set)`, `wait_for(reply | invite_accepted, timeout)`.

The graph is stored as JSON in `campaign_versions`. Editing a live campaign creates a new version. Enrollments already running stay on their version, or are moved explicitly through a mapping of old nodes to new ones.

### 8.4 Inbound

Provider webhook → verify signature → normalise into a `message_received`, `invite_accepted` or `account_status_changed` event → wake enrollments in `wait_for` → stop sequences on a reply where the campaign says to → queue a sentiment job 5 minutes after the lead's last message (interested, neutral or not interested).

## 9. API, MCP and auth

| Surface | Path | Auth |
|---|---|---|
| Web app | `/` | Better Auth session cookie |
| REST | `/api/v1/*` | `Authorization: Bearer sk-outto-…`, tied to one user and one workspace |
| OpenAPI | `/api/v1/openapi` | Public |
| MCP | `/mcp/v1` | OAuth 2.1 (app identity documents + RFC 7591 dynamic registration), or an API key |
| MCP tool list | `/mcp/v1/tools` | Public |
| Inbound provider webhooks | `/hooks/{provider}` | Provider signature |

Conventions:
- Errors: `401` bad key, `409` with `data.reason` (for example `account_not_active`), `422` invalid input, `429` with `action`, `window`, `retryAfterSeconds` and current usage.
- Pagination by cursor everywhere.
- Every write is recorded as an event with `actor_user_id` and `via` (ui, api, mcp, campaign).
- Agents can create drafts but cannot approve them. Approval is UI-only and logged.
- Agent docs: `/llms.txt`, `/llms-full.txt` and an onboarding `SKILL.md`, generated from the same schemas.
- A free, keyless demo (read-only search, a few calls per IP per day) can be added later as a growth channel.

## 10. Permissions

| Capability | Workspace member | Member with account access | Account owner |
|---|---|---|---|
| See account, status, limits | ✓ | ✓ | ✓ |
| Run campaigns, send, approve drafts | | ✓ | ✓ |
| Inbox: lead conversations from the point they became a lead | | ✓ | ✓ |
| Inbox: earlier history and non-lead chats | | | ✓ |
| Pause, change limits, share, delete | | | ✓ (admins may delete) |

The same check filters events, API responses and webhook deliveries. A webhook sees what its creator can see.

## 11. Outbound webhooks

- Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`), `whsec_` secrets shown once.
- Delivered by the worker; retried at 10 minutes and 1 hour; delivery log visible to the user.
- Event types are chosen per webhook, or `all`. Receivers must ignore types they don't know.

## 12. AI

| Job | Model tier | Notes |
|---|---|---|
| Compose (campaign step, one-off, preview) | Larger Claude model | Input: lead profile, properties, conversation, step prompt, sender's profile. Output: message + subject |
| Sentiment | Small Claude model | Runs 5 minutes after the lead's last message |
| Onboarding: ICP research, first campaign draft | Larger model + web/LinkedIn tools | Optional for v1 |

Generated text is rewritten at send time with fresh context. Previews say that the sent text may differ. Every generation is stored with its prompt version for debugging and evaluation.

## 13. Observability and operations

- OpenTelemetry trace from scheduler → dispatcher → provider call, keyed by `task_id`.
- Sentry for errors; PostHog for product analytics and feature flags.
- Dashboards: tasks due vs executed, 429s per account, provider error rate, queue lag.
- Alerts: queue lag over 5 minutes, provider error rate over 5%, account auto-pauses spiking.
- Backups: Cloud SQL point-in-time recovery. Secrets in Secret Manager.

## 14. Delivery plan

| Phase | Scope |
|---|---|
| **0. Foundations** | Monorepo, auth, workspaces, API keys, database, CI, Cloud Run deploy |
| **1. MVP (LinkedIn)** | Provider adapter, connect accounts, leads + CSV import, suppressions, campaign builder (invite → wait → message), scheduler, dispatcher, rate limiter, inbox, REST + MCP for these features |
| **2. AI + agents** | AI steps, previews, drafts and approvals, sentiment, webhooks, OAuth for MCP, agent docs |
| **3. Teams + billing** | Account sharing and access, Stripe seats, linked billing workspaces, connect links |
| **4. More channels** | Email (Gmail/Outlook), Instagram, browser extension, CRM sync (HubSpot, Attio, Pipedrive) |

## 15. Where Outto could differ (proposals)

1. **Email from day one** as a lower-risk second channel. Needle is LinkedIn- and Instagram-first.
2. **Signal-triggered enrollment:** start a sequence when a buying signal fires (a new hire, a post on a topic, someone engaging with a post) rather than only from static lists.
3. **Built-in evaluation:** track reply and interest rate per prompt version, so AI steps can be A/B tested.

## 16. Open questions

| # | Question | Default if undecided |
|---|---|---|
| 1 | Who is the first customer (agencies, founders, recruiters)? | Founders and small GTM teams |
| 2 | Channels at launch? | LinkedIn, then email |
| 3 | Build or buy the LinkedIn integration? | Buy (unified provider) for v1 |
| 4 | Cloud: GCP (Cloud Run) or Vercel + a managed Postgres? | GCP Cloud Run |
| 5 | Pricing unit? | Per connected sender account per month |
| 6 | Data region (EU customers)? | Single region in the EU or US, chosen before launch |
