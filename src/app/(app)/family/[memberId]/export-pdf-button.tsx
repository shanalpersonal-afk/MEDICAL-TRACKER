"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Download, X } from "lucide-react";
import { toast } from "sonner";
import type { Member } from "@/lib/db/schema";
import type { VitalReading } from "@/app/api/members/[id]/vitals/vitals-model";
import type { MemberTrendData } from "@/lib/lab/trends";
import type { BriefMedicine, BriefRecord } from "@/lib/export/doctor-brief-pdf";

async function fetchBriefData<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to load member data");
  return response.json();
}

async function fetchBriefMedicines(id: string) {
  const { medicines } = await fetchBriefData<{ medicines: BriefMedicine[] }>(`/api/members/${id}/medicines`);
  return medicines;
}

export function ExportPdfButton({ member, records }: { member: Member; records: BriefRecord[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const id = encodeURIComponent(member.id);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const [specialties, setSpecialties] = useState<string[] | null>(null);
  const [specialty, setSpecialty] = useState("");
  const [includeLabs, setIncludeLabs] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // Load medicine-only specialties when the user chooses a focused export.
  useEffect(() => {
    if (!focused) return;
    let cancelled = false;
    setLoadError(false);
    setSpecialties(null);
    async function loadSpecialties() {
      try {
        const [pdf, medicines] = await Promise.all([
          import("@/lib/export/doctor-brief-pdf"),
          fetchBriefMedicines(id),
        ]);
        if (cancelled) return;
        const options = pdf.getBriefSpecialties(records, medicines);
        setSpecialties(options);
        setSpecialty(current => options.includes(current) ? current : options[0] ?? "");
      } catch {
        if (!cancelled) setLoadError(true);
      }
    }
    void loadSpecialties();
    return () => { cancelled = true; };
  }, [focused, id, records]);

  function openExportOptions() {
    setFocused(false);
    setSpecialty("");
    setSpecialties(null);
    setIncludeLabs(false);
    setLoadError(false);
    dialog.current?.showModal();
  }

  async function downloadDoctorBrief() {
    if (busy || (focused && !specialties?.includes(specialty))) return;
    setBusy(true);
    try {
      // Refresh the safety list for every export. Focused briefs only request labs on opt-in.
      const [pdf, medicines, vitals, trends] = await Promise.all([
        import("@/lib/export/doctor-brief-pdf"),
        fetchBriefMedicines(id),
        focused ? null : fetchBriefData<{ vitals: VitalReading[] }>(`/api/members/${id}/vitals`),
        !focused || includeLabs ? fetchBriefData<MemberTrendData>(`/api/lab-insights/trends?memberId=${id}`) : null,
      ]);
      const data = { member, records, medicines };
      const { document, filename } = vitals && trends
        ? pdf.createDoctorBriefPdf({
            ...data, vitals: vitals.vitals, triage: pdf.classifyBriefMarkers(trends), insight: trends.insight,
          })
        : pdf.createDoctorBriefPdf({
            ...data, specialty, triage: trends ? pdf.classifyBriefMarkers(trends) : undefined,
          });
      await document.save(filename, { returnPromise: true });
      dialog.current?.close();
    } catch {
      toast.error("Could not export the health brief. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={openExportOptions} disabled={busy} aria-haspopup="dialog"
        className="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/20 px-3 text-xs font-semibold disabled:opacity-60">
        <Download className="h-3.5 w-3.5" /> Export PDF
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { if (busy) event.preventDefault(); }}
        className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border bg-card p-5 text-card-foreground shadow-xl backdrop:bg-black/50">
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-bold">Export PDF</h2>
          <button type="button" aria-label="Close export options" disabled={busy} onClick={() => dialog.current?.close()}
            className="rounded-full p-2 hover:bg-muted disabled:opacity-50">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Both briefs include all active long-term medications for drug safety.
        </p>
        <fieldset disabled={busy} className="mt-4 space-y-2 text-sm">
          <legend className="sr-only">Brief type</legend>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" name={titleId} checked={!focused} onChange={() => setFocused(false)} className="accent-primary" />
            <span className="font-semibold">Full Doctor Visit Brief</span>
          </label>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" name={titleId} checked={focused} onChange={() => setFocused(true)} className="accent-primary" />
            <span className="font-semibold">Focused Specialty Brief</span>
          </label>
          {focused && (
            <div className="space-y-3 px-1 py-2">
              {specialties?.length ? (
                <>
                  <label className="block font-medium">
                    Specialty
                    <select value={specialty} onChange={event => setSpecialty(event.target.value)}
                      className="mt-1 block h-11 w-full rounded-lg border bg-background px-3">
                      {specialties.map(label => <option key={label}>{label}</option>)}
                    </select>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" checked={includeLabs} onChange={event => setIncludeLabs(event.target.checked)}
                      className="h-4 w-4 accent-primary" />
                    Include Flagged Lab Panels
                  </label>
                </>
              ) : (
                <p role="status" className="text-muted-foreground">
                  {loadError ? "Could not load specialties. Select the full brief or try again."
                    : specialties ? "No specialties are tagged yet. Choose the full brief to export this profile."
                    : "Loading specialties…"}
                </p>
              )}
            </div>
          )}
        </fieldset>
        <button type="button" onClick={downloadDoctorBrief} disabled={busy || (focused && !specialties?.includes(specialty))}
          className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50">
          <Download className="h-4 w-4" /> {busy ? "Preparing PDF…" : "Download PDF"}
        </button>
      </dialog>
    </>
  );
}
