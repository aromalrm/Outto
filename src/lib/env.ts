export const env = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  supabaseKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
  supabaseServiceKey: process.env.SUPABASE_SECRET_KEY ?? "",
  unipileDsn: process.env.UNIPILE_DSN ?? "", // e.g. https://api8.unipile.com:13851
  unipileApiKey: process.env.UNIPILE_API_KEY ?? "",
  unipileWebhookSecret: process.env.UNIPILE_WEBHOOK_SECRET ?? "",
  apolloApiKey: process.env.APOLLO_API_KEY ?? "",
  hubspotToken: process.env.HUBSPOT_ACCESS_TOKEN ?? "",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "",
  slackWebhookUrl: process.env.SLACK_WEBHOOK_URL ?? "",
  bookingWebhookSecret: process.env.BOOKING_WEBHOOK_SECRET ?? "",
  appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  // custom domains are added to this Vercel project through its API
  vercelToken: process.env.VERCEL_API_TOKEN ?? "",
  vercelProjectId: process.env.VERCEL_PROJECT_ID ?? "",
  vercelTeamId: process.env.VERCEL_TEAM_ID ?? "",
  // billing: one subscription per organization, quantity = LinkedIn seats; tiers and interval live on the Stripe prices
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  stripePriceMonthly: process.env.STRIPE_PRICE_MONTHLY ?? "",
  stripePriceAnnual: process.env.STRIPE_PRICE_ANNUAL ?? "",
  stripeTrialDays: Number(process.env.STRIPE_TRIAL_DAYS ?? 7) || 0,
};

export const supabaseConfigured = Boolean(env.supabaseUrl && env.supabaseKey);
export const unipileConfigured = Boolean(env.unipileDsn && env.unipileApiKey);
export const apolloConfigured = Boolean(env.apolloApiKey);
export const hubspotConfigured = Boolean(env.hubspotToken);
export const anthropicConfigured = Boolean(env.anthropicApiKey);
export const slackConfigured = /^https:\/\/hooks\.slack\.com\//.test(env.slackWebhookUrl);
export const vercelDomainsConfigured = Boolean(env.vercelToken && env.vercelProjectId);
export const billingConfigured = Boolean(env.stripeSecretKey && env.stripeWebhookSecret && env.stripePriceMonthly);
