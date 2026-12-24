# Prosp rebuild: product teardown, system design and tech stack

Status: draft for review · Reference product: Prosp (prosp.ai, "Prosp V2") · Researched: 2026-12-24

Sources: prosp.ai (home, pricing, /for/agency, /for/GTM-Teams, /llm-info, /mcp, /mcp/docs.md), help.prosp.ai (about 25 articles), a public host scan of prosp.ai (30 Nov 2026), public profiles of former Prosp engineers, TrustMRR. Anything marked **(inferred)** is our reading of the evidence, not something Prosp states.

---

## 1. What Prosp is, in one paragraph

Cloud LinkedIn outreach for agencies and sales teams. Users connect LinkedIn accounts (each gets its own residential proxy), build lead lists from LinkedIn/Sales Navigator searches, post engagers or CSVs, and run multi-step sequences: visits, likes, comments, invites, messages, InMails and **AI voice notes in the sender's cloned voice**. Replies from every account land in one unified inbox. Agencies get a client workspace per customer and full white-labelling. Everything is also exposed over webhooks, a REST API and a 105-tool MCP server.

| Fact | Value |
|---|---|
| Revenue (last verified, Feb 2026) | ~$128k MRR, ~1,100 subscriptions |
| Claimed users | 150k (former engineer's profile) |
| Pricing unit | Per connected LinkedIn account, billed every 4 weeks |
| Tiers | 1–5 accts $79.99 · 6–30 $59.99 · 31+ $39.99 per account (monthly); annual ~23% off; +2.9% processing fee |
| Unlimited | Team members, workspaces, campaigns, actions |
| Trial | 14 days, no card |
| Core differentiator | Per-prospect voice notes in a cloned voice |

---

## 2. Feature inventory (what to rebuild)

### 2.1 Accounts and safety

| Feature | How Prosp does it |
|---|---|
| Connect LinkedIn | 3 ways: **credentials + 2FA** (with free proxy), **Chrome extension** (copies the session), **manual `li_at` cookie**. Also "bring your own proxy" |
| Dedicated residential proxy | One per account, free, changeable in the browser only |
| Sales Navigator / Recruiter | Detected per account; unlocks Sales Nav search, InMail |
| Account states | Connected · Disconnected ("cookie expired": captcha, restriction, logout) · **Parked** (auto after 7 days with no running campaign; user clicks Activate) |
| Auto-stop | Campaign stops when its account disconnects; resumes where it left off after reconnect |
| Warm-up | New accounts ramp over 14 days |
| Weekly invite cap | When LinkedIn's weekly cap hits, invite steps pause; other steps keep running |
| Sender rotation | A lead gets a random sender among those under their limit; the sender then stays fixed for that lead |
| Rental avatars | Pre-warmed LinkedIn profiles rented from Prosp (see section 9: we should not build this) |
| "Ban protection" | Replacement slot is free if LinkedIn restricts an account (a billing policy, not software) |

### 2.2 Lead sources

| Source | Notes |
|---|---|
| LinkedIn search URL | Paste URL → extract and import |
| Sales Navigator search URL | Seat required |
| Post engagers | Likers and/or commenters; option to **keep importing future reactions** |
| My network | 1st-degree connections |
| CSV | AI column mapping; custom columns become message variables |
| Chrome extension | "Add to Prosp" button on LinkedIn search, post, event and group pages |
| Built-in "Find Leads" | Filter by title, company size, geography, recent activity (inferred: Sales Nav/LinkedIn search through the provider) |
| Event / group members, paste URLs | "Coming soon" in V2 |
| Import review | Duplicates across lists/campaigns wait for a user choice before the import finishes |
| Email extraction | Only from 1st-degree connections who list an email on their profile (visit-profile step, then export) |

### 2.3 Sequence builder

| Actions | Conditions |
|---|---|
| Visit profile | Has a LinkedIn URL |
| Like last post | Lead is 1st degree |
| Comment on last post (AI) | Opened LinkedIn message |
| Reply to comment | Check data in column (custom field) |
| Send connection request (+ note, 200/300 chars) | Is Open Profile (uses a profile visit) |
| Send message | |
| **Send voice note** (pre-recorded/uploaded MP3, or **AI text-to-voice in cloned voice**) | |
| Send InMail | |
| Message an Open Profile (free InMail) | |
| Wait X days | |
| Add tags | |

Plus: built-in templates ("Connect and follow up", "Profile warm-up"), save own templates, publish a sequence as a new version, validate before publish.

### 2.4 Campaign settings

| Setting | Default |
|---|---|
| Messages / day | 30 |
| InMails / day | 5 |
| Invites / day | 30 |
| Comments / day (incl. replies) | 80 |
| Likes / day | 80 |
| Profile visits / day | 80 |
| Schedule | Days on/off + hours; time zone (was UTC-only in V1, per-campaign time zone in V2) |
| Senders | One or more accounts (rotation) |

Note: Prosp's limits are **per campaign**, so users must split an account's budget across campaigns by hand (their help docs: "7 + 7 + 6 = 20"). Outto already enforces caps **per account**, which is better. Keep that.

Prosp's own recommended safe limits (from their help center):

| Action | Free/Premium | Sales Navigator |
|---|---|---|
| Invites | 20/day, 100/week | 30–50/day, 150–250/week |
| Messages | 100/week (free), 150/week (premium) | |
| InMail | | 50/month (Recruiter Lite 100/month) |
| Open Profile InMail | 800/month | |
| Profile views | 80/day (free), 150/day (premium) | 150/day |
| Comments | 60/day | |

### 2.5 AI personalisation

| Feature | Detail |
|---|---|
| Syntax | `{{variable}}` = data, `[instruction]` = AI writes this part. Mixed with plain text in one message |
| Variables | First name, company, headline, about, job title, **last post**, custom CSV columns |
| Prompt library | Community prompts (with run counts), saved/favourited, my prompts; share to community |
| Fallback copy | Text used when personalisation can't be generated (sparse profile) |
| Preview | Generate for several selected leads before launch; enriches those leads on demand |
| Write with AI | Generate or rewrite a whole step's copy |
| Interested detection | Flags positive replies |
| "What to fix" | AI recommendations on the analytics page |

### 2.6 Voice notes (the flagship)

| Step | Detail |
|---|---|
| Clone | Record ≥30 s reading a script in the browser → "Clone my voice" |
| Voice settings | Stability, similarity, style, speaker boost (these are exactly ElevenLabs' voice settings, so the provider is almost certainly **ElevenLabs**, inferred) |
| One voice per sender slot | Voices are linked to sender accounts |
| Script | Text with `{{variables}}` and `[AI instructions]`, rendered per lead at send time |
| Preview | Play the note for several leads; check name pronunciation and placeholders |
| Static mode | Record in-app or upload MP3 once for everyone |
| Delivery | Sent as a native LinkedIn voice message (LinkedIn caps these at about 60 s) |

### 2.7 Unified inbox

All accounts and clients in one list. Filters: campaign, client/workspace, sender, unread, replied, tags. Assign/hand off to a teammate, reply as the sender, attachments, sync a thread on demand. A former Prosp engineer also built Gmail/Outlook/SMTP-IMAP email threads into the same inbox (V1).

### 2.8 Analytics

Funnel (acceptance, reply, interested/conversion) over 7/30/90 days; per-campaign and per-sender leaderboards with account health; benchmarks against similar teams; AI "what to fix".

### 2.9 Agency features

| Feature | Detail |
|---|---|
| Company → workspaces | One company (billing), unlimited client workspaces |
| Roles | Admin vs member; per-member workspace access |
| White label | Brand title, logo, favicon, **custom domain**; clients log into a portal that looks like the agency's |
| Client privacy | Connecting a client's account gives the agency no access to the profile itself |
| Seat pool | Total / assigned / available account slots across workspaces |

### 2.10 Integrations and developer surface

| Surface | Detail |
|---|---|
| Webhooks | Events: invitation sent/accepted, message/voice/InMail sent, lead replied (message or InMail), profile visited, lead followed, post liked, comment posted, comment replied, tag added, contact added, profile extracted. Signed; "Test & enable" sends a ping and enables only if it succeeds; delivery log |
| REST API | V1: `POST /api/v1/leads` with `api_key`, `linkedin_url`, `list_id`, `campaign_id`, `data`. V2 API "being built" |
| MCP | `https://app.prosp.ai/mcp`, Streamable HTTP, **OAuth only** (no API key), 105 tools, every tool tagged read / write / "changes live data"; browser hand-off links for connect-LinkedIn, change proxy, record voice, add card |
| Zapier / Make / n8n | Through webhooks + the leads endpoint |
| CRM | HubSpot (native), others through webhooks or "ask Claude/ChatGPT to move it" |

MCP tool groups (counts): account/workspaces 12 · LinkedIn senders 3 · leads 10 · imports 14 · campaigns 18 · copy/templates/prompts 12 · voice 8 · inbox 5 · team 7 · billing 7 · webhooks 9.

---

## 3. Prosp's observed tech stack

| Layer | What we found | Evidence |
|---|---|---|
| Marketing site | Next.js 16.2 (Turbopack), React, on Vercel | Response headers, `/_next/` chunks |
| App | `app.prosp.ai` on Vercel (V2); `beta.prosp.ai` on Vercel | DNS CNAMEs to vercel-dns |
| Backend / DB | **Supabase** (`api.prosp.ai` → `*.supabase.co`) | DNS CNAME |
| Product analytics | PostHog, proxied through `/ingest` (session recording, surveys, flags) | Script paths |
| Support / help center | Intercom (widget + help.prosp.ai) | Scripts, DNS |
| Errors | Sentry | Named in scripts; engineer's post |
| Payments | Stripe; billing portal on `billing.prosp.ai` (Slicker, failed-payment recovery) | DNS, TrustMRR |
| Affiliates | Rewardful | Engineer's post |
| Email | Mailgun (transactional), Brevo (marketing), Google Workspace | DNS |
| Booking | Cal.com | Scripts |
| Ad tracking | Meta Pixel + server-side GTM (Stape on `server.prosp.ai`) | Scripts, DNS |
| Issue tracking | Linear | Engineer's post |
| Chrome extension | Plasmo, Manifest V3 (sideloaded zip, v4.2) | Former engineer's profile, help article |
| Voice cloning / TTS | ElevenLabs (inferred) | Voice-setting names match ElevenLabs exactly |
| LinkedIn execution | Not public. Cloud sessions + per-account residential proxy. Either own automation or a unified API such as Unipile (inferred) | Help articles |
| Font | Poppins | Google Fonts request |

**Takeaway:** Prosp runs on almost the same stack Outto already uses (Next.js on Vercel + Supabase). We don't need a different architecture to match it.

---

## 4. Recommendation: build it on Outto, don't start over

Outto (branch `claude/exciting-albattani-a69v69`) already has: Next.js 16 + Supabase + Vercel, Unipile for LinkedIn, Claude for writing, a campaign engine with per-account caps and sending windows, inbox, approvals, analytics, HubSpot, Clay, Cal.com/Calendly, REST `/api/v1`, MCP, API keys.

| Prosp area | Outto today | Gap to close |
|---|---|---|
| Connect LinkedIn | Unipile hosted auth | Cookie connect, extension connect, per-account proxy, parked state |
| Lead sources | CSV, LinkedIn search import, Clay, Apollo | Sales Nav URL, post engagers (+ live follow), network, import review |
| Steps | view_profile, invite, wait_connected, message, email, wait, branch | like post, comment post, reply comment, InMail, Open Profile message, **voice note**, add tag |
| Conditions | connected, has_email, has_linkedin | is 1st degree, opened message, column check, is Open Profile |
| AI | Claude compose, sentiment, drafts/approvals | `[instruction]` inline syntax, prompt library, fallback copy, multi-lead preview, comment writer |
| Voice | none | Whole feature (section 6) |
| Rotation | Senders per campaign | Random-under-limit, sticky per lead |
| Workspaces | Workspace per team | Company → many workspaces, seat pool, roles per workspace |
| White label | none | Branding + custom domains |
| Webhooks | Inbox webhooks (partial) | Full outbound webhook product (events, signing, test-and-enable, delivery log) |
| MCP | Present | Grow to Prosp's coverage, OAuth 2.1, read/write annotations, browser hand-off links |
| Billing | none | Stripe per-account tiers, 4-week cycle |
| Extension | none | Plasmo MV3 extension |

---

## 5. System design

### 5.1 Overview

```mermaid
flowchart LR
  subgraph Clients
    UI[Web app + white-label domains]
    EXT[Chrome extension]
    AG[MCP clients: Claude, ChatGPT]
    DEV[REST / Zapier / Make]
  end

  subgraph Vercel["Vercel: Next.js app"]
    MW[proxy.ts: host → workspace branding]
    APP[App routes + server actions]
    API["/api/v1 REST + OpenAPI"]
    MCP["/api/mcp (OAuth 2.1)"]
    HOOK["/api/webhooks/* (Unipile, Stripe, ElevenLabs)"]
    TICK["/api/cron/* workers"]
  end

  subgraph Supabase
    PG[(Postgres + RLS)]
    CRON[pg_cron + pg_net: 1-min ticks]
    ST[(Storage: voice samples, rendered notes, CSVs)]
    AUTH[Auth]
  end

  UNI[Unipile: LinkedIn sessions, proxies, webhooks]
  EL[ElevenLabs: voice clone + TTS]
  CL[Claude API]
  STR[Stripe]
  PH[PostHog]
  SEN[Sentry]

  UI --> MW --> APP
  EXT --> API
  AG --> MCP
  DEV --> API
  APP & API & MCP --> PG
  CRON -->|HTTP every minute| TICK
  TICK --> PG
  TICK --> UNI
  TICK --> EL
  TICK --> CL
  UNI -->|replies, accepts, status| HOOK --> PG
  TICK -->|outbound webhooks| CustURL[Customer URLs]
  APP --> STR
  STR --> HOOK
  APP --> ST
```

### 5.2 Workers (all idempotent, all re-entrant)

| Worker | Cadence | Job |
|---|---|---|
| `tick` (scheduler + dispatcher) | Every minute | Pick due enrollments `FOR UPDATE SKIP LOCKED`, evaluate the node, reserve a rate-limit slot, execute through Unipile |
| `voice-render` | On demand, before a voice step is due | Render script → Claude fills `[...]` → ElevenLabs TTS → convert to M4A/AAC ≤60 s → Storage |
| `compose` | Before a message/comment step is due | Fill `[...]` blocks with Claude; fallback copy on failure |
| `inbox-sync` | Webhook-driven + 15-min backfill | Store messages, detect replies, stop sequences, sentiment |
| `post-engagers` | Hourly for "follow future reactions" imports | Pull new likers/commenters, import new leads |
| `account-health` | Every 15 min | Detect disconnects, park idle accounts (7 days), advance warm-up |
| `webhooks-out` | Every minute | Deliver queued events, retry at 1 min / 10 min / 1 h / 6 h |
| `billing-sync` | Stripe webhook | Seats, plan, dunning state |

**Scheduling on Vercel Hobby:** Hobby crons are too coarse. Use Supabase `pg_cron` + `pg_net` to call `/api/cron/tick` every minute with a shared secret. That works on any Vercel plan and keeps one stack. Move to a long-running worker (Fly.io / Railway / Vercel Pro + Queues) only if one tick can't finish its batch in time.

### 5.3 Rate limiting and safety (extends Outto's `limits.ts`)

| Rule | Design |
|---|---|
| Caps are per **account**, not per campaign | `usage_counters(account_id, action, window)`; campaigns draw from the account's budget |
| Day + week caps | Invites have both (default 20/day, 100/week; Sales Nav 40/day, 200/week) |
| Warm-up | 14-day ramp from 20% to 100% of the cap |
| Weekly-cap hit from LinkedIn | Provider error → pause **only invite steps** for that account for 72 h |
| Human pacing | Random gap 1–4 min between actions per account; messages to the same lead can be stacked (Prosp users like this) |
| Sending window | Campaign time zone, days + hours, ±15 min jitter |
| Parked | No running campaign for 7 days → `parked`; dispatcher skips; one-click activate |
| Disconnect | Unipile status webhook → account `disconnected` → its campaigns hold; resume in place on reconnect |
| One tool per account | Onboarding warning; not enforceable |

### 5.4 Sequence engine changes

New step types and their provider calls:

| Step | Unipile call (verify each against current Unipile docs) | Counts against |
|---|---|---|
| `like_post` | List user posts → add reaction to latest | likes |
| `comment_post` | Latest post → AI comment → create comment | comments |
| `reply_comment` | Reply to the lead's comment on our post | comments |
| `inmail` | Send InMail (Sales Nav/Recruiter) | inmails |
| `open_profile_message` | Check `is_open_profile` → InMail without credits | messages |
| `voice_note` | Send message with audio attachment as a voice message | messages |
| `add_tag` | Internal | none |
| Condition `is_first_degree` | Profile `network_distance` | profile visit |
| Condition `opened_message` | Read receipts from chat | none |
| Condition `field_check` | Lead `properties` jsonb (equals, contains, empty) | none |

Each condition has a `yes` and `no` branch (graph, not a straight list), so `steps` becomes `nodes` + `edges` stored as a versioned JSON graph. Running enrollments stay on their version.

### 5.5 Data model additions

| Table | Key fields | Purpose |
|---|---|---|
| `companies` | id, name, stripe_customer_id, plan, seat_count | Billing owner above workspaces |
| `company_members` | company_id, user_id, role (admin/member) | |
| `workspace_access` | workspace_id, user_id | Which workspaces a member sees |
| `brandings` | company_id, title, logo_path, favicon_path, primary_color | White label |
| `custom_domains` | company_id, domain, vercel_status, verified_at | White label |
| `proxies` | id, account_id, provider, country, kind (ISP/residential), status | One per account |
| `voices` | id, workspace_id, owner_user_id, elevenlabs_voice_id, settings jsonb, sample_path, consent_at | Cloned voices |
| `voice_senders` | voice_id, account_id | Which senders speak with which voice |
| `voice_renders` | id, task_id, voice_id, script, audio_path, duration_ms, chars | Cache + audit + cost tracking |
| `ai_prompts` | id, workspace_id, name, body, visibility (private/community), runs | Prompt library |
| `prompt_favorites` | user_id, prompt_id | |
| `tags` / `lead_tags` | name, color / lead_id, tag_id | Tags (also on conversations) |
| `lead_imports` | id, kind (csv/search/salesnav/post/network), source_url, follow_new, status, counts | Import jobs |
| `import_reviews` | import_id, lead_id, conflict (exists_in_list/campaign), choice | Duplicate review |
| `campaign_senders` | campaign_id, account_id | Rotation pool |
| `enrollments.sender_account_id` | | Sticky sender per lead |
| `webhook_endpoints` / `webhook_deliveries` | url, secret, events[], status (draft/active/paused) / attempt, status_code, response | Outbound webhooks |
| `oauth_clients` / `oauth_grants` | | MCP OAuth 2.1 + dynamic client registration |

### 5.6 White label

1. Agency enters `app.agency.com` → we call the **Vercel Domains API** to add it to the project and show the DNS record to add.
2. `src/proxy.ts` reads the `Host` header → looks up `custom_domains` → sets branding (title, logo, favicon, colours) for the request.
3. Supabase Auth: add each verified domain to the allowed redirect URLs (Management API), or run auth through our main domain and redirect back.
4. Transactional email from the agency's brand name (Resend/Mailgun with per-domain sender, optional).

### 5.7 Chrome extension

| Function | Design |
|---|---|
| Connect account | Read the LinkedIn session cookies (`li_at`, `JSESSIONID`) + user agent → POST to `/api/v1/accounts/connect` → Unipile cookie-based connect with the account's proxy |
| Add to list | Content script on search / Sales Nav / post / event / group pages → "Add to Outto" → sends URLs or profile IDs; the backend does the extraction through the provider |
| Auth | Extension signs in with a short-lived token from the web app |
| Build | Plasmo, MV3, publish to the Chrome Web Store (Prosp ships a sideloaded zip; we can do better) |
| Warning | Using LinkedIn manually in the same browser can expire the session; tell users to prefer credential connect |

### 5.8 MCP and API

Keep Outto's single service layer; grow the tool list toward Prosp's 105 tools, grouped the same way. Add:

- OAuth 2.1 with dynamic client registration (Claude/ChatGPT connectors need it); keep API keys for REST.
- Tool annotations: `readOnlyHint`, `destructiveHint` on every tool.
- `get_browser_handoff`: returns a signed link for steps that need a person (connect LinkedIn, record voice, add card).
- `get_workflow_guide`: step-by-step tool order for common jobs.
- Preview-before-delete pattern (`preview_lead_deletion` → `delete_leads`).

---

## 6. Voice notes: detailed design

```mermaid
sequenceDiagram
  participant U as User (browser)
  participant APP as Outto
  participant EL as ElevenLabs
  participant T as tick worker
  participant C as Claude
  participant P as Unipile

  U->>APP: record ≥30 s sample + consent checkbox
  APP->>EL: Instant Voice Clone (sample)
  EL-->>APP: voice_id
  Note over APP: voices row, linked to sender accounts
  T->>APP: voice step due for lead
  T->>C: fill [instructions] in script with lead profile + last post
  C-->>T: final script (≤ ~140 words)
  T->>EL: TTS (voice_id, settings, model)
  EL-->>T: MP3
  T->>T: ffmpeg → M4A/AAC, check ≤60 s
  T->>P: send voice message in the LinkedIn chat
  T->>APP: voice_renders row, event, usage counter
```

| Decision | Choice |
|---|---|
| Provider | ElevenLabs Instant Voice Cloning (matches Prosp); keep a `VoiceProvider` interface so Cartesia or others can replace it |
| Model | A low-latency multilingual TTS model; pick by A/B on naturalness, not latency |
| Render timing | Render up to 1 h before the step is due, so the send itself is fast; re-render if the lead's data changed |
| Script guardrails | Script check before launch: missing variables, guessed details, placeholders that would be read aloud, length > 60 s |
| Name pronunciation | Preview per lead; optional phonetic override field on the lead |
| Consent | Only the sender can clone their own voice; record consent text + timestamp; delete voice on request |
| Cost tracking | Characters per render stored in `voice_renders`; show usage per workspace |
| Audio format | Confirm with Unipile which format LinkedIn accepts as a native voice message (expected M4A/AAC). Use `ffmpeg-static` in the function |

---

## 7. Full tech stack for the rebuild

| Layer | Choice | Why |
|---|---|---|
| App framework | Next.js 16 (App Router), React 19, TypeScript | Already in Outto; same as Prosp |
| Styling | Tailwind CSS v4 + shadcn-style components | Already in Outto |
| Validation | Zod 4 | One schema for UI, REST, MCP |
| Database | Supabase Postgres with RLS | Already in Outto; same as Prosp |
| Auth | Supabase Auth (email, Google) + our OAuth 2.1 server for MCP | |
| Jobs | Postgres tables + `FOR UPDATE SKIP LOCKED`; `pg_cron` + `pg_net` 1-minute ticks | No extra infrastructure, works on Vercel Hobby |
| Files | Supabase Storage | Voice samples, renders, CSVs |
| Hosting | Vercel (custom domains API for white label) | Already in Outto; same as Prosp |
| LinkedIn | Unipile (sessions, proxies, messaging, search, posts, webhooks) | Already integrated; behind a `ChannelProvider` interface |
| Proxies | Unipile-managed, or one static residential/ISP proxy per account from a proxy vendor | Prosp's "dedicated proxy" promise |
| AI writing | Claude: larger model for messages/comments/scripts, small model for sentiment and CSV mapping | Already in Outto |
| Voice | ElevenLabs (clone + TTS), `ffmpeg-static` for conversion | Matches Prosp |
| Payments | Stripe Billing: per-account quantity, 3 volume tiers, 4-week interval, annual/quarterly prices | Matches Prosp |
| Analytics | PostHog (proxied via `/ingest`), Vercel Analytics | Same as Prosp |
| Errors | Sentry | Same as Prosp |
| Support | Intercom or Crisp; help center | Same as Prosp |
| Email (transactional) | Resend or Mailgun | |
| Extension | Plasmo, Manifest V3 | Same as Prosp |
| Tests | Vitest (already), Playwright for key flows | |

---

## 8. Delivery plan

| Phase | Scope | Rough size |
|---|---|---|
| **R0. Fix the deploy** | Get the current Outto deploy healthy; move ticks to `pg_cron` (1 min) | 1–2 days |
| **R1. Sequence parity** | Graph builder with yes/no branches; new steps (like, comment, reply comment, InMail, Open Profile, add tag); new conditions; per-account caps with weekly invite cap; warm-up; parked state; sender rotation | 1–2 weeks |
| **R2. AI parity** | `{{var}}` + `[instruction]` syntax; prompt library; fallback copy; multi-lead preview; AI comments | 1 week |
| **R3. Voice notes** | Clone, settings, per-sender voices, render worker, preview, static MP3 mode, guardrails | 1–2 weeks |
| **R4. Lead sources** | Sales Nav URL, post engagers (+ follow new), network, import review, Find Leads UI | 1 week |
| **R5. Agency** | Companies → workspaces, roles, seat pool, white label + custom domains | 1–2 weeks |
| **R6. Billing** | Stripe tiers, trial, seat changes, dunning | 1 week |
| **R7. Developer surface** | Outbound webhooks product; MCP OAuth + tool coverage + hand-off links; REST v1 for leads | 1 week |
| **R8. Extension** | Plasmo extension: connect account + add to list | 1 week |
| **R9. Analytics** | Funnels 7/30/90, sender/campaign leaderboards, account health, AI "what to fix" | 1 week |

---

## 9. Risks and lines we should not cross

| Risk | Position |
|---|---|
| LinkedIn's User Agreement prohibits automation | Same risk Prosp carries. Conservative per-account defaults, explicit customer acceptance at connect, clear copy that accounts can be restricted |
| **Rental LinkedIn profiles** ("pre-warmed avatars") | **Recommend not building.** These are accounts operated under identities that aren't the person sending, which means fake or borrowed profiles and impersonating someone to prospects. High legal and platform risk |
| Voice cloning misuse | Clone only the account owner's own voice, with recorded consent; no cloning from uploaded third-party audio |
| Storing LinkedIn cookies/credentials | Prefer Unipile hosted auth so we never hold passwords; encrypt any stored cookie; never log them |
| Vendor dependence (Unipile, ElevenLabs) | Provider interfaces from day one; per-account cost tracked |
| Vercel Hobby limits | Function duration and cron frequency; `pg_cron` ticks + small batches, or upgrade to Pro |
| GDPR (EU leads) | Data region choice, deletion endpoint, suppression list honoured everywhere |

---

## 10. Unit economics (estimates to verify with each vendor)

| Cost per connected account / month | Estimate |
|---|---|
| Unipile LinkedIn account | ~$5–6 at volume |
| Dedicated proxy (if not bundled) | ~$2–5 |
| Claude (≈1,000 generated messages/comments) | ~$1–3 |
| ElevenLabs (≈150 voice notes × ~250 chars ≈ 37k chars) | ~$4–8 depending on plan |
| **Total** | **~$12–22** vs Prosp's $40–80 price per account |

---

## 11. Decisions needed from you

| # | Question | My default |
|---|---|---|
| 1 | Build on the existing Outto codebase, or a fresh repo? | **Build on Outto** (same stack as Prosp, most of the engine exists) |
| 2 | Rental LinkedIn profiles? | **No** (section 9) |
| 3 | Voice provider | ElevenLabs behind an interface |
| 4 | Keep email as a channel (Outto has it; Prosp V2 dropped it from marketing)? | Keep, as a fallback step after LinkedIn |
| 5 | Scheduler | `pg_cron` 1-minute ticks on the current Vercel plan |
| 6 | First target customer | Agencies (Prosp's core: white label + workspaces drive the 6–30 account tier) |
| 7 | Order of phases | R0 → R1 → R3 (voice is the wedge) → R2 → R5 → R6 → rest |
