"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import type { Member, HealthRecord } from "@/lib/db/schema";
import type { VitalReading } from "@/app/api/members/[id]/vitals/vitals-model";
import type { MemberTrendData } from "@/lib/lab/trends";
import type { BriefMedicine } from "@/lib/export/doctor-brief-pdf";

async function fetchBriefData<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to load member data");
  return response.json();
}

export function ExportPdfButton({ member, records }: { member: Member; records: HealthRecord[] }) {
  const [busy, setBusy] = useState(false);

  async function downloadDoctorBrief() {
    setBusy(true);
    try {
      const id = encodeURIComponent(member.id);
      const [pdf, medicines, vitals, trends] = await Promise.all([
        import("@/lib/export/doctor-brief-pdf"),
        fetchBriefData<{ medicines: BriefMedicine[] }>(`/api/members/${id}/medicines`),
        fetchBriefData<{ vitals: VitalReading[] }>(`/api/members/${id}/vitals`),
        fetchBriefData<MemberTrendData>(`/api/lab-insights/trends?memberId=${id}`),
      ]);
      const { document, filename } = pdf.createDoctorBriefPdf({
        member, records, medicines: medicines.medicines, vitals: vitals.vitals,
        triage: pdf.classifyBriefMarkers(trends),
        insight: trends.insight,
      });
      await document.save(filename, { returnPromise: true });
    } catch {
      toast.error("Could not export the health brief. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" onClick={downloadDoctorBrief} disabled={busy}
      className="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/20 px-3 text-xs font-semibold disabled:opacity-60">
      <Download className="h-3.5 w-3.5" /> {busy ? "Preparing PDF..." : "Export PDF"}
    </button>
  );
}
