"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronDown, Pill, Plus, ScanLine, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { extractMemberPrescription, getLocalPrescriptionDate, type ReviewedPrescription, type ReviewedPrescriptionMedicine } from "@/lib/ai/extract-prescription";

import { uploadOriginalMedicalFile, validateMedicalFile } from "../../lab-insights/upload-original-file";
import type { UploadedMedicalFile } from "@/app/api/uploadthing/medical-file";
import { prescriptionSpecialties, type PrescriptionSpecialty } from "@/app/api/extract/prescription/specialties";
import { SpecialtyBadge, useSpecialtyFilter } from "./specialty-filters";

type SavedMedicine = ReviewedPrescriptionMedicine & {
  specialty: string | null;
  id: string;
  healthRecordId: string | null;
  isActive: boolean;
  doctorName: string;
  prescribedDate: string;
  visitSummary: string;
};
type PrescriptionReview = ReviewedPrescription & { id: string; source: "prescription" | "manual" };

const emptyMedicine = (): ReviewedPrescriptionMedicine => ({
  name: "", dosage: "", frequency: "", durationText: "", courseType: "long_term",
});

function createPrescriptionReview(source: PrescriptionReview["source"], prescription?: ReviewedPrescription): PrescriptionReview {
  return {
    id: crypto.randomUUID(), source,
    specialty: prescription?.specialty ?? "Other",
    doctorName: prescription?.doctorName ?? "",
    visitDate: prescription?.visitDate || getLocalPrescriptionDate(),
    visitSummary: prescription?.visitSummary ?? "",
    medicines: prescription?.medicines.length ? prescription.medicines : [emptyMedicine()],
  };
}

export function MemberMedicines({ memberId, canWrite, onSaved }: { memberId: string; canWrite: boolean; onSaved: () => void }) {
  const endpoint = `/api/members/${encodeURIComponent(memberId)}/medicines`;
  const fileInput = useRef<HTMLInputElement>(null);
  const [medicines, setMedicines] = useState<SavedMedicine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [originalFile, setOriginalFile] = useState<File | null>(null);
  const [attachment, setAttachment] = useState<UploadedMedicalFile | null>(null);
  const [review, setReview] = useState<PrescriptionReview | null>(null);
  const [reviewNotice, setReviewNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    async function loadMedicines() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Couldn't load medicines.");
        if (!controller.signal.aborted) {
          setMedicines(data.medicines);
          setError("");
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setMedicines([]);
          setError(error instanceof Error ? error.message : "Couldn't load medicines.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadMedicines();
    return () => controller.abort();
  }, [endpoint, revision]);

  // Prescription extraction ends in an editable review before any records are created.
  async function uploadPrescription(file: File) {
    setExtracting(true);
    setReviewNotice("");
    try {
      validateMedicalFile(file);
      const prescription = await extractMemberPrescription(memberId, file);
      setOriginalFile(file);
      setAttachment(null);
      if (!prescription.medicines.length) setReviewNotice("No readable medicines were found. Enter the medicines manually or try a clearer prescription.");
      setReview(createPrescriptionReview("prescription", prescription));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't read this prescription.");
    } finally {
      setExtracting(false);
    }
  }

  function updateReviewedMedicine(index: number, update: Partial<ReviewedPrescriptionMedicine>) {
    setReview((current) => current && ({ ...current, medicines: current.medicines.map((medicine, position) => position === index ? { ...medicine, ...update } : medicine) }));
  }

  async function saveReviewedPrescription(event: FormEvent) {
    event.preventDefault();
    if (!review || busy || !canWrite) return;
    setBusy(true);
    try {
      let uploadedFile = attachment;
      if (review.source === "prescription" && !uploadedFile) {
        if (!originalFile) throw new Error("Choose the original prescription file.");
        uploadedFile = await uploadOriginalMedicalFile(originalFile, memberId, review.id);
        setAttachment(uploadedFile);
      }
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...review, attachment: uploadedFile ?? undefined }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Couldn't save medicines.");
      toast.success("Medicines saved");
      setReview(null);
      setAttachment(null);
      setOriginalFile(null);
      setRevision((value) => value + 1);
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save medicines.");
    } finally {
      setBusy(false);
    }
  }

  async function changeMedicineStatus(medicine: SavedMedicine, method: "PATCH" | "DELETE") {
    if (!canWrite || busy) return;
    const message = method === "PATCH" ? `Mark ${medicine.name} as stopped?` : `Delete ${medicine.name} from this member's medicines?`;
    if (!window.confirm(message)) return;
    setBusy(true);
    try {
      const response = await fetch(`${endpoint}?medicineId=${encodeURIComponent(medicine.id)}`, { method });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Couldn't update medicine.");
      setMedicines((current) => method === "DELETE" ? current.filter((item) => item.id !== medicine.id) : current.map((item) => item.id === medicine.id ? { ...item, isActive: false } : item));
      toast.success(method === "PATCH" ? "Medicine marked as stopped" : "Medicine deleted");
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't update medicine.");
    } finally {
      setBusy(false);
    }
  }

  // Ongoing treatment stays visible; short courses and stopped medicines are grouped below.
  const { pills, filteredItems } = useSpecialtyFilter(medicines);
  const ongoing = filteredItems.filter((medicine) => medicine.courseType === "long_term" && medicine.isActive);
  const stopped = filteredItems.filter((medicine) => medicine.courseType === "long_term" && !medicine.isActive);
  const visits = new Map<string, SavedMedicine[]>();
  for (const medicine of filteredItems.filter((item) => item.courseType === "short_term")) {
    const key = medicine.healthRecordId || `${medicine.prescribedDate || "unknown"}|${medicine.doctorName}|${medicine.specialty ?? ""}`;
    const visit = visits.get(key) ?? [];
    visit.push(medicine);
    visits.set(key, visit);
  }
  const sortedVisits = [...visits.entries()].sort(([, a], [, b]) => b[0].prescribedDate.localeCompare(a[0].prescribedDate));

  function medicineRow(medicine: SavedMedicine) {
    return <div key={medicine.id} className="rounded-xl border bg-background p-3 space-y-2">
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 rounded-lg bg-teal-500/10 p-2 text-teal-700 dark:text-teal-300"><Pill className="h-4 w-4" /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold break-words">{medicine.name}</p>
            {medicine.courseType === "long_term" && <SpecialtyBadge specialty={medicine.specialty} />}
          </div>
          <p className="text-sm text-muted-foreground break-words">{[medicine.dosage, medicine.frequency.replaceAll("_", " "), medicine.durationText].filter(Boolean).join(" · ") || "Schedule unspecified"}</p>
          <p className="mt-1 text-xs text-muted-foreground break-words">{[medicine.doctorName, medicine.prescribedDate].filter(Boolean).join(" · ") || "Visit details unavailable"}</p>
        </div>
      </div>
      {canWrite && <div className="flex flex-wrap justify-end gap-2">
        {medicine.courseType === "long_term" && medicine.isActive && <Button variant="outline" size="sm" disabled={busy || extracting || !!review} onClick={() => changeMedicineStatus(medicine, "PATCH")}>Stop</Button>}
        <Button variant="ghost" size="sm" className="text-destructive" disabled={busy || extracting || !!review} onClick={() => changeMedicineStatus(medicine, "DELETE")}>Delete</Button>
      </div>}
    </div>;
  }

  return <section className="rounded-2xl border bg-card p-4 space-y-4" aria-label="Member medicines">
    <div className="flex items-center gap-2">
      <Pill className="h-5 w-5 text-primary" />
      <h2 className="font-bold text-lg">Medicines</h2>
    </div>
    {canWrite && <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf" className="hidden" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void uploadPrescription(file);
      }} />
      <Button className="min-h-11" disabled={extracting || busy || !!review} onClick={() => fileInput.current?.click()}><Upload className="h-4 w-4" /> {extracting ? "Reading prescription…" : "+ Upload Prescription"}</Button>
      <Button variant="outline" className="min-h-11" disabled={extracting || busy || !!review} onClick={() => { setReviewNotice(""); setAttachment(null); setOriginalFile(null); setReview(createPrescriptionReview("manual")); }}><Plus className="h-4 w-4" /> Add Medicine</Button>
    </div>}
    {/* Review the visit and confirm the treatment course for each medicine. */}
    {canWrite && review && <form onSubmit={saveReviewedPrescription} className="rounded-xl border bg-muted/30 p-3 space-y-3">
      <h3 className="font-bold">{review.source === "prescription" ? "Review & Edit prescription" : "Add medicine"}</h3>
      {reviewNotice && <p role="status" className="text-sm text-muted-foreground">{reviewNotice}</p>}
      <p className="text-xs text-muted-foreground">Check the details against the prescription, then confirm each medicine's course.</p>
      <fieldset disabled={busy} className="space-y-3">
        <label className="block text-sm font-medium space-y-1">
          Specialty
          <select
            className="block h-11 w-full rounded-md border bg-background px-3 text-sm"
            value={review.specialty}
            onChange={(event) => setReview({ ...review, specialty: event.target.value as PrescriptionSpecialty })}
          >
            {prescriptionSpecialties.map((label) => <option key={label}>{label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium space-y-1">Doctor name<Input maxLength={240} value={review.doctorName} onChange={(event) => setReview({ ...review, doctorName: event.target.value })} /></label>
        <label className="block text-sm font-medium space-y-1">Visit date<Input type="date" required value={review.visitDate} onChange={(event) => setReview({ ...review, visitDate: event.target.value })} /></label>
        <label className="block text-sm font-medium space-y-1">Visit summary<textarea maxLength={10000} className="w-full rounded-md border bg-background p-2 text-sm" rows={3} value={review.visitSummary} onChange={(event) => setReview({ ...review, visitSummary: event.target.value })} /></label>
        {review.medicines.map((medicine, index) => <div key={index} className="rounded-xl border bg-card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-semibold text-sm">Medicine {index + 1}</h4>
            <Button type="button" variant="ghost" size="sm" disabled={review.medicines.length === 1} onClick={() => setReview({ ...review, medicines: review.medicines.filter((_, position) => position !== index) })}>Remove</Button>
          </div>
          <label className="block text-sm font-medium space-y-1">Name<Input required maxLength={240} value={medicine.name} onChange={(event) => updateReviewedMedicine(index, { name: event.target.value })} /></label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="block text-sm font-medium space-y-1">Dosage<Input maxLength={240} value={medicine.dosage} onChange={(event) => updateReviewedMedicine(index, { dosage: event.target.value })} /></label>
            <label className="block text-sm font-medium space-y-1">Frequency<Input maxLength={240} value={medicine.frequency} onChange={(event) => updateReviewedMedicine(index, { frequency: event.target.value })} /></label>
          </div>
          <label className="block text-sm font-medium space-y-1">Duration<Input maxLength={240} value={medicine.durationText} onChange={(event) => updateReviewedMedicine(index, { durationText: event.target.value })} /></label>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Medicine course</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {([ ["long_term", "Long-Term Ongoing"], ["short_term", "Short-Term Visit"] ] as const).map(([value, label]) => <Button key={value} size="sm" type="button" variant={medicine.courseType === value ? "default" : "outline"} className="h-auto min-h-11 whitespace-normal px-2" aria-pressed={medicine.courseType === value} onClick={() => updateReviewedMedicine(index, { courseType: value })}>{label}</Button>)}
            </div>
          </fieldset>
        </div>)}
        <Button type="button" variant="outline" className="w-full" disabled={review.medicines.length >= 100} onClick={() => setReview({ ...review, medicines: [...review.medicines, emptyMedicine()] })}><Plus className="h-4 w-4" /> Add another medicine</Button>
        <div className="flex gap-2">
          <Button type="submit" className="flex-1" disabled={busy}>{busy ? "Saving…" : "Save medicines"}</Button>
          <Button type="button" variant="outline" onClick={() => { setReview(null); setAttachment(null); setOriginalFile(null); }}>Cancel</Button>
        </div>
      </fieldset>
    </form>}
    {loading ? <p role="status" className="text-sm text-muted-foreground">Loading medicines…</p> : error ? <div className="space-y-2"><p role="alert" className="text-sm text-destructive">{error}</p><Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>Retry</Button></div> : <>
      {pills}
      {/* Active long-term medicines are the main daily treatment list. */}
      <div className="space-y-2">
        <h3 className="font-bold text-sm">Active Long-Term Medicines ({ongoing.length})</h3>
        {ongoing.length ? ongoing.map(medicineRow) : <p className="text-sm text-muted-foreground rounded-xl border border-dashed p-3">No active long-term medicines.</p>}
      </div>
      <details className="rounded-xl border p-3 space-y-3">
        <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm font-semibold">Short-Term Doctor Visits ({visits.size}) <ChevronDown className="h-4 w-4" /></summary>
        {sortedVisits.length ? sortedVisits.map(([key, visit]) => <div key={key} className="space-y-2 border-t pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold">{[visit[0].prescribedDate || "Date unknown", visit[0].doctorName].filter(Boolean).join(" · ")}</p>
            <SpecialtyBadge specialty={visit[0].specialty} />
          </div>
          {visit[0].visitSummary && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{visit[0].visitSummary}</p>}
          {visit.map(medicineRow)}
        </div>) : <p className="text-sm text-muted-foreground">No short-term visits.</p>}
      </details>
      {stopped.length > 0 && <details className="rounded-xl border p-3 space-y-3">
        <summary className="flex cursor-pointer items-center justify-between text-sm font-semibold">Stopped Long-Term Medicines ({stopped.length}) <ChevronDown className="h-4 w-4" /></summary>
        {stopped.map(medicineRow)}
      </details>}
    </>}
    {/* Medicine strip scanning is a separate read-only lookup. */}
    <Link href="/medicine" className="flex items-center justify-center gap-2 rounded-xl border p-3 text-center text-sm font-semibold text-muted-foreground hover:bg-muted"><ScanLine className="h-4 w-4 shrink-0" /> Quick Scan Medicine Strip (Read-Only)</Link>
  </section>;
}
