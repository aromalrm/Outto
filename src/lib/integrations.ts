import "server-only";

const LIST = [
  { name: "Unipile", env: "UNIPILE_API_KEY", purpose: "LinkedIn and email sending, inbox sync" },
  { name: "Anthropic", env: "ANTHROPIC_API_KEY", purpose: "Drafting, reply tagging, reply drafts" },
  { name: "HubSpot", env: "HUBSPOT_ACCESS_TOKEN", purpose: "Dedupe, suppression, activity sync" },
  { name: "Apollo", env: "APOLLO_API_KEY", purpose: "Email and company enrichment" },
  { name: "Slack", env: "SLACK_WEBHOOK_URL", purpose: "Alerts on interested replies" },
  { name: "Calendly / Cal.com", env: "BOOKING_WEBHOOK_SECRET", purpose: "Mark leads booked" },
  { name: "Vercel", env: "VERCEL_API_TOKEN", purpose: "Custom domains for white label" },
  { name: "Stripe", env: "STRIPE_SECRET_KEY", purpose: "Billing per LinkedIn account" },
] as const;

export function integrationStatus() {
  return LIST.map((i) => ({ ...i, configured: Boolean(process.env[i.env]) }));
}
