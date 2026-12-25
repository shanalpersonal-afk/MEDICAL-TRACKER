"use client";

import { useState } from "react";
import { prescriptionSpecialties } from "@/app/api/extract/prescription/specialties";

// Count each row once and keep untagged entries visible under All.
export function useSpecialtyFilter<T extends { specialty?: string | null }>(items: T[]) {
  const [selected, setSelected] = useState("All");
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.specialty) counts.set(item.specialty, (counts.get(item.specialty) ?? 0) + 1);
  }
  const active = counts.has(selected) ? selected : "All";
  const labels = ["All", ...prescriptionSpecialties.filter((label) => counts.has(label))];
  const pills = items.length > 0 && (
    <div role="group" aria-label="Filter by specialty" className="flex gap-1.5 overflow-x-auto pb-1">
      {labels.map((label) => (
        <button
          key={label}
          type="button"
          aria-pressed={label === active}
          onClick={() => setSelected(label)}
          className="shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        >
          {label} <span className="tabular-nums">({label === "All" ? items.length : counts.get(label)})</span>
        </button>
      ))}
    </div>
  );
  return {
    pills,
    filteredItems: active === "All" ? items : items.filter((item) => item.specialty === active),
  };
}

export function SpecialtyBadge({ specialty }: { specialty?: string | null }) {
  if (!specialty) return null;
  return <span className="inline-block rounded-md bg-teal-500/10 px-2 py-0.5 text-xs font-medium text-teal-800 dark:text-teal-200">{specialty}</span>;
}
