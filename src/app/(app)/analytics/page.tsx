import { parsePeriod } from "@/lib/analytics/rates";
import { loadAnalytics } from "@/lib/services/analytics";
import { AnalyticsView } from "./analytics-view";

export const metadata = { title: "Analytics · Outto" };

const UUID = /^[0-9a-f-]{36}$/;

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string; campaign?: string }> }) {
  const sp = await searchParams;
  const days = parsePeriod(sp.days);
  const data = await loadAnalytics(days, sp.campaign && UUID.test(sp.campaign) ? sp.campaign : undefined);
  return <AnalyticsView days={days} {...data} />;
}
