# Outto

Internal outbound tool: LinkedIn and email campaigns with AI drafts, human approval and one inbox.

- Spec: [`docs/outto-spec.md`](docs/outto-spec.md) (v1.0, locked)
- Reference research: [`docs/needle-reference-spec.md`](docs/needle-reference-spec.md)

## Stack
Next.js 16 (App Router, Cache Components) · Supabase (Postgres, Auth, RLS) · Unipile (LinkedIn and email) · Claude · Vercel

## Setup
1. `pnpm install`
2. Copy `.env.example` to `.env.local` and fill in the Supabase and Unipile values.
3. Apply the schema: `supabase db push` (or run `supabase/migrations/*.sql` in order in the SQL editor).
   Already applied to the Supabase project **Outto** (`kmrqqlwqbwvlsyfyplyi`, ap-south-1).
4. In Supabase Auth, enable Email (magic link) and Google. Add `<app-url>/auth/callback` to the redirect URLs.
5. `pnpm dev`

The first person to sign in becomes the admin. Everyone after that needs an invite (Settings → Team).

## Status
| Phase | Scope | State |
|---|---|---|
| P0 | App, design system, landing, sign-in, onboarding, schema and RLS, invites, Unipile sender connect and health | Built |
| P1 | Leads: lists, CSV import, LinkedIn/Sales Nav search import, suppressions, Apollo enrichment, HubSpot duplicate check | Built (LinkedIn search, Apollo and HubSpot not yet run against live accounts) |
| P2 | Campaigns: sequence builder, enrollment, scheduler, limits | Next |
| P3–P6 | AI and approvals, inbox, HubSpot and analytics, agent layer | Planned |
