"use client";

import { recordDate, type LinkedTest } from "@/app/api/members/[id]/records/timeline";
import type { TimelineRecord } from "./member-record-card";

export type ReportNavigation = {
  reports: Map<string, TimelineRecord>;
  showReport: (recordId: string) => void;
};

const reportDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

// Resolve the live record so a deleted report leaves a plain completed test.
export function AdvisedTestBadge({ name, completed, link, navigation }: {
  name: string;
  completed: boolean;
  link?: LinkedTest;
  navigation: ReportNavigation;
}) {
  const report = link && navigation.reports.get(link.linkedRecordId);
  if (!completed || !report) {
    return <span className="rounded-lg bg-muted px-2 py-1 text-xs break-words">
      {name}{completed && " · Completed"}
    </span>;
  }
  const label = <>✓ {name} → View Report ({reportDate.format(new Date(recordDate(report)))})</>;
  const style = "rounded-lg bg-primary/10 px-2 py-1 text-left text-xs font-medium text-primary hover:underline";
  if (report.fileUrl) {
    const endpoint = `/api/members/${encodeURIComponent(report.member_id)}/records/${encodeURIComponent(report.id)}?original=1`;
    return <a href={endpoint} target="_blank" rel="noopener noreferrer" className={style}>{label}</a>;
  }
  return <button type="button" className={style} onClick={() => navigation.showReport(report.id)}>{label}</button>;
}
