"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DIAGNOSTIC_REPORT_TYPES, type DiagnosticReport, type ExtractedDiagnosticReport } from "@/app/api/lab-insights/diagnostic/diagnostic-report";

export type ReviewedDiagnosticSection = Omit<DiagnosticReport, "keyFindings"> & {
  id: string;
  findingsText: string;
};

export function createDiagnosticReview(section: ExtractedDiagnosticReport): ReviewedDiagnosticSection {
  return {
    id: crypto.randomUUID(),
    reportType: section.reportType ?? "Other diagnostic report",
    reportDate: section.reportDate ?? "",
    facilityName: section.facilityName ?? "",
    findingsText: section.keyFindings.join("\n"),
    impression: section.impression ?? "",
  };
}

export function DiagnosticSectionsReview({ sections, locked, onChange }: {
  sections: ReviewedDiagnosticSection[];
  locked: boolean;
  onChange: (sections: ReviewedDiagnosticSection[]) => void;
}) {
  function updateSection(id: string, fields: Partial<ReviewedDiagnosticSection>) {
    onChange(sections.map((section) => section.id === id ? { ...section, ...fields } : section));
  }

  if (!sections.length) return null;
  return <section className="space-y-3">
    <h3 className="text-sm font-semibold">Diagnostic / Scan Reports Found ({sections.length})</h3>
    {sections.map((section) => (
      <Card key={section.id}>
        <CardContent className="space-y-3 py-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-semibold">{section.reportType}</h4>
            {!locked && <Button variant="ghost" size="sm" onClick={() => onChange(sections.filter((item) => item.id !== section.id))}>Remove</Button>}
          </div>
          <fieldset disabled={locked} className="space-y-3">
            <label className="block text-sm font-medium space-y-1">Report type
              <select className="w-full rounded-xl border bg-background p-2.5 text-sm" value={section.reportType} onChange={(event) => updateSection(section.id, { reportType: event.target.value as DiagnosticReport["reportType"] })}>
                {DIAGNOSTIC_REPORT_TYPES.map((type) => <option key={type}>{type}</option>)}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium space-y-1">Report date<Input required type="date" value={section.reportDate} onChange={(event) => updateSection(section.id, { reportDate: event.target.value })} /></label>
              <label className="block text-sm font-medium space-y-1">Facility name<Input maxLength={300} value={section.facilityName} onChange={(event) => updateSection(section.id, { facilityName: event.target.value })} /></label>
            </div>
            <label className="block text-sm font-medium space-y-1">Key findings (one per line)
              <textarea className="w-full rounded-xl border bg-background p-2.5 text-sm" rows={5} value={section.findingsText} onChange={(event) => updateSection(section.id, { findingsText: event.target.value })} />
            </label>
            <label className="block text-sm font-medium space-y-1">Impression / conclusion
              <textarea className="w-full rounded-xl border bg-background p-2.5 text-sm" rows={3} maxLength={10000} value={section.impression} onChange={(event) => updateSection(section.id, { impression: event.target.value })} />
            </label>
          </fieldset>
        </CardContent>
      </Card>
    ))}
  </section>;
}
