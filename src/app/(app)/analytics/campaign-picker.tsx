"use client";

import { useRouter } from "next/navigation";

/** Picks which campaign's step drop-off to show. */
export function CampaignPicker({ campaigns, value, days }: { campaigns: { id: string; name: string }[]; value: string; days: number }) {
  const router = useRouter();
  return (
    <select
      aria-label="Campaign"
      value={value}
      onChange={(e) => router.push(`/analytics?days=${days}&campaign=${e.target.value}#steps`, { scroll: false })}
      className="h-8 border border-line bg-paper px-2 text-[13px]"
    >
      {campaigns.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}
