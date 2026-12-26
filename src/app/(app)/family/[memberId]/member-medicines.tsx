"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronDown, Clock3, Pill, Plus, ScanLine, Upload } from "lucide-react";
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
type PrescriptionReview = ReviewedPrescription & { id: string; source: "prescription" | "manual"; manualFileEntry: boolean };

// Check the earliest dose first, from before breakfast through bedtime.
const earlyMorning = /\b(?:empty[\s_-]+stomach|before[\s_-]+breakfast|bbf)\b/i;
const morning = /\b(?:morning\b|breakfast\b|1\s*-\s*[01]\s*-)/i;
const afternoon = /\b(?:afternoon\b|lunch\b|[01]\s*-\s*1\s*-)/i;
const evening = /\bevening\b/i;
const night = /\b(?:night|dinner|bedtime|hs|[01]\s*-\s*[01]\s*-\s*1)\b/i;

function getMedicineDailySortRank(medicine: SavedMedicine) {
  const schedule = (medicine.timing?.trim() || medicine.frequency).replaceAll("_", " ");
  if (earlyMorning.test(schedule)) return 1;
  if (morning.test(schedule)) return 2;
  if (afternoon.test(schedule)) return 3;
  if (evening.test(schedule)) return 4;
  if (night.test(schedule)) return 5;
  return 6;
}

function getTimingBadgeStyle(timing: string) {
  // Use teal for multiple doses and a single color for each part of the day.
  const isMorning = earlyMorning.test(timing) || morning.test(timing);
  const isAfternoon = afternoon.test(timing);
  const isEvening = evening.test(timing);
  const isNight = night.test(timing);
  const doseTimes = [isMorning, isAfternoon, isEvening, isNight].filter(Boolean);
  if (doseTimes.length > 1) return "bg-teal-50 text-teal-800 border-teal-200";
  if (isMorning) return "bg-amber-50 text-amber-800 border-amber-200";
  if (isAfternoon) return "bg-sky-50 text-sky-800 border-sky-200";
  if (isEvening) return "bg-orange-50 text-orange-800 border-orange-200";
  if (isNight) return "bg-indigo-50 text-indigo-800 border-indigo-200";
  return "bg-slate-100 text-slate-700 border-slate-200";
}

const emptyMedicine = (): ReviewedPrescriptionMedicine => ({
  name: "", dosage: "", frequency: "", timing: "", durationText: "", courseType: "long_term",
});

function createPrescriptionReview(source: PrescriptionReview["source"], prescription?: ReviewedPrescription): PrescriptionReview {
  return {
    id: crypto.randomUUID(), source,
    manualFileEntry: source === "prescription" && !prescription,
    specialty: prescription?.specialty ?? "Other",
    doctorName: prescription?.doctorName ?? "",
    facilityName: prescription?.facilityName ?? "",
    diagnosis: prescription?.diagnosis ?? "",
    chiefComplaints: prescription?.chiefComplaints ?? [],
    clinicalNotes: prescription?.clinicalNotes ?? "",
    testsAdvised: prescription?.testsAdvised ?? [],
    instructions: prescription?.instructions ?? [],
    followUpDate: prescription?.followUpDate ?? "",
    visitDate: prescription?.visitDate || getLocalPrescriptionDate(),
    visitSummary: prescription?.visitSummary ?? "",
    medicines: source === "manual" ? [emptyMedicine()] : prescription?.medicines ?? [],
  };
}

const timesOfDay = ["Morning", "Afternoon", "Evening", "Night", "Bedtime"];
const foodInstructions = ["Empty Stomach", "Before Food", "After Food"];

function MedicineTimingInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  // Join times with an ampersand and separate the food instruction with a dot.
  // Keep custom times intact and allow a food instruction on its own.
  const parts = value.split(/\s*•\s*/);
  const lastPart = parts[parts.length - 1].trim();
  const food = foodInstructions.find((label) => label.toLowerCase() === lastPart.toLowerCase())
    ?? (/^(before|after) (breakfast|lunch|dinner)$/i.test(lastPart) ? lastPart : undefined);
  const timeText = (food ? parts.slice(0, -1) : parts).join(" • ");
  const times = timeText.split(/\s*&\s*/).map((time) => time.trim()).filter(Boolean);

  function toggleTimeOfDay(label: string) {
    const remaining = times.filter((time) => time.toLowerCase() !== label.toLowerCase());
    if (remaining.length === times.length) remaining.push(label);
    const ordered = timesOfDay.filter((time) => remaining.includes(time));
    const custom = remaining.filter((time) => !timesOfDay.includes(time));
    const updatedTimes = [...custom, ...ordered].join(" & ");
    onChange([updatedTimes, food].filter(Boolean).join(" • "));
  }

  return <div className="space-y-2">
    <label className="block text-sm font-medium space-y-1">
      Timing
      <Input maxLength={240} value={value} placeholder="8:00 AM • Before Food" onChange={(event) => onChange(event.target.value)} />
    </label>
    <div className="flex flex-wrap gap-1.5">
      {timesOfDay.filter((label) => label !== "Night" || times.includes(label)).map((label) => <TimingChip key={label} label={label}
        selected={times.some((time) => time.toLowerCase() === label.toLowerCase())}
        onClick={() => toggleTimeOfDay(label)} />)}
    </div>
    <div className="flex flex-wrap gap-1.5">
      {foodInstructions.map((label) => <TimingChip key={label} label={label} selected={food === label}
        onClick={() => onChange([times.join(" & "), food === label ? "" : label].filter(Boolean).join(" • "))} />)}
    </div>
  </div>;
}

function TimingChip({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return <button type="button" aria-pressed={selected} onClick={onClick}
    className="min-h-9 rounded-full border px-3 text-xs font-medium transition-colors hover:bg-muted aria-pressed:border-teal-600 aria-pressed:bg-teal-600/15 aria-pressed:text-teal-800 dark:aria-pressed:text-teal-200">
    {label}
  </button>;
}

function MedicineFields({ medicine, onChange }: {
  medicine: ReviewedPrescriptionMedicine;
  onChange: (update: Partial<ReviewedPrescriptionMedicine>) => void;
}) {
  return <>
    <label className="block text-sm font-medium space-y-1">Name<Input required maxLength={240} value={medicine.name} onChange={(event) => onChange({ name: event.target.value })} /></label>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <label className="block text-sm font-medium space-y-1">Dosage<Input maxLength={240} value={medicine.dosage} onChange={(event) => onChange({ dosage: event.target.value })} /></label>
      <label className="block text-sm font-medium space-y-1">Frequency<Input maxLength={240} value={medicine.frequency} onChange={(event) => onChange({ frequency: event.target.value })} /></label>
    </div>
    <MedicineTimingInput value={medicine.timing ?? ""} onChange={(timing) => onChange({ timing })} />
    <label className="block text-sm font-medium space-y-1">Duration<Input maxLength={240} value={medicine.durationText} onChange={(event) => onChange({ durationText: event.target.value })} /></label>
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">Medicine course</legend>
      <div className="grid grid-cols-2 gap-1.5">
        {([ ["long_term", "Long-Term Ongoing"], ["short_term", "Short-Term Visit"] ] as const).map(([value, label]) => <Button key={value} size="sm" type="button" variant={medicine.courseType === value ? "default" : "outline"} className="h-auto min-h-11 whitespace-normal px-2" aria-pressed={medicine.courseType === value} onClick={() => onChange({ courseType: value })}>{label}</Button>)}
      </div>
    </fieldset>
  </>;
}

type MedicineDraft = Omit<PrescriptionReview, "specialty"> & { specialty: string };

function getEditableMedicineFields(draft: MedicineDraft) {
  return { ...draft.medicines[0], doctorName: draft.doctorName, specialty: draft.specialty };
}

function MedicineEditor({ editing, draft, busy, onChange, onSave, onCancel }: {
  editing: boolean;
  draft: MedicineDraft;
  busy: boolean;
  onChange: (draft: MedicineDraft) => void;
  onSave: (event: FormEvent) => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} aria-labelledby="medicine-editor-title"
    className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-lg rounded-2xl border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-black/50"
    onCancel={(event) => {
      event.preventDefault();
      if (!busy) onCancel();
    }}>
    <form onSubmit={onSave}>
      <h3 id="medicine-editor-title" className="border-b px-5 py-4 text-lg font-bold">
        {editing ? "Edit Medicine" : "Add Medicine"}
      </h3>
      <fieldset disabled={busy} className="space-y-3 p-5">
        <MedicineFields medicine={draft.medicines[0]} onChange={(update) =>
          onChange({ ...draft, medicines: [{ ...draft.medicines[0], ...update }] })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium space-y-1">
            Doctor name
            <Input maxLength={240} value={draft.doctorName} onChange={(event) => onChange({ ...draft, doctorName: event.target.value })} />
          </label>
          <label className="block text-sm font-medium space-y-1">
            Specialty
            <select className="block h-11 w-full rounded-md border bg-background px-3 text-sm"
              value={draft.specialty}
              onChange={(event) => onChange({ ...draft, specialty: event.target.value })}>
              <option value="">Unspecified</option>
              {draft.specialty && !prescriptionSpecialties.some((label) => label === draft.specialty) &&
                <option>{draft.specialty}</option>}
              {prescriptionSpecialties.map((label) => <option key={label}>{label}</option>)}
            </select>
          </label>
        </div>
        {!editing && <>
          <label className="block text-sm font-medium space-y-1">
            Visit date
            <Input type="date" required value={draft.visitDate} onChange={(event) => onChange({ ...draft, visitDate: event.target.value })} />
          </label>
          <label className="block text-sm font-medium space-y-1">
            Visit summary
            <textarea maxLength={10000} className="w-full rounded-md border bg-background p-2 text-sm" rows={2}
              value={draft.clinicalNotes} onChange={(event) => onChange({ ...draft, clinicalNotes: event.target.value })} />
          </label>
        </>}
      </fieldset>
      <div className="sticky bottom-0 flex gap-2 border-t bg-card px-5 py-3">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button type="submit" className="flex-1" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Add Medicine"}</Button>
      </div>
    </form>
  </dialog>;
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
  const [editor, setEditor] = useState<{ id?: string; draft: MedicineDraft; original: MedicineDraft } | null>(null);
  const [review, setReview] = useState<PrescriptionReview | null>(null);
  const [extractionError, setExtractionError] = useState("");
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

  function openMedicineEditor(medicine?: SavedMedicine) {
    const draft: MedicineDraft = createPrescriptionReview("manual");
    if (medicine) {
      const { name, dosage, frequency, timing, durationText, courseType, doctorName, specialty } = medicine;
      draft.medicines = [{ name, dosage, frequency, timing: timing ?? "", durationText, courseType }];
      draft.doctorName = doctorName;
      draft.specialty = specialty ?? "";
    }
    setEditor({ id: medicine?.id, draft, original: draft });
  }

  async function saveMedicineEditor(event: FormEvent) {
    event.preventDefault();
    if (!editor || busy || !canWrite) return;
    const { id, draft, original } = editor;
    const previous = getEditableMedicineFields(original);
    const changes = Object.entries(getEditableMedicineFields(draft))
      .filter(([field, value]) => value !== previous[field as keyof typeof previous]);
    if (id && !changes.length) {
      setEditor(null);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(id ? `${endpoint}?medicineId=${encodeURIComponent(id)}` : endpoint, {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id
          ? Object.fromEntries(changes)
          : { ...draft, specialty: draft.specialty || null }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Couldn't save medicine.");
      toast.success(id ? "Medicine updated" : "Medicine added");
      setEditor(null);
      setRevision((value) => value + 1);
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save medicine.");
    } finally {
      setBusy(false);
    }
  }

  // Prescription extraction ends in an editable review before any records are created.
  async function uploadPrescription(file: File) {
    try {
      validateMedicalFile(file);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Choose a valid medical file.");
      return;
    }
    setExtracting(true);
    setExtractionError("");
    try {
      setOriginalFile(file);
      setAttachment(null);
      const prescription = await extractMemberPrescription(memberId, file);
      setReview(createPrescriptionReview("prescription", prescription));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't read this prescription.";
      setExtractionError(message);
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
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...review, visitSummary: review.clinicalNotes, attachment: uploadedFile ?? undefined }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Couldn't save this visit.");
      toast.success(review.medicines.length ? "Medicines saved" : "Outpatient consultation saved");
      setReview(null);
      setAttachment(null);
      setOriginalFile(null);
      setRevision((value) => value + 1);
      onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save this visit.");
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
  const ongoing = filteredItems
    .filter((medicine) => medicine.courseType === "long_term" && medicine.isActive)
    .sort((a, b) => getMedicineDailySortRank(a) - getMedicineDailySortRank(b)
      || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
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
          {medicine.timing?.trim() && <span className={`mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${getTimingBadgeStyle(medicine.timing)}`}>
            <Clock3 className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 break-words">{medicine.timing}</span>
          </span>}
          <p className="mt-1 text-xs text-muted-foreground break-words">{[medicine.doctorName, medicine.prescribedDate].filter(Boolean).join(" · ") || "Visit details unavailable"}</p>
        </div>
      </div>
      {canWrite && <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" size="sm" disabled={busy || extracting || !!review} onClick={() => openMedicineEditor(medicine)}>Edit</Button>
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
      <Button className="min-h-11" disabled={extracting || busy || !!review} onClick={() => fileInput.current?.click()}><Upload className="h-4 w-4" /> {extracting ? "Reading file…" : "+ Upload Prescription"}</Button>
      <Button variant="outline" className="min-h-11" disabled={extracting || busy || !!review} onClick={() => openMedicineEditor()}><Plus className="h-4 w-4" /> Add Medicine</Button>
    </div>}
    {canWrite && editor && <MedicineEditor
      editing={!!editor.id}
      draft={editor.draft}
      busy={busy}
      onChange={(draft) => setEditor({ ...editor, draft })}
      onSave={saveMedicineEditor}
      onCancel={() => setEditor(null)}
    />}
    {/* Keep the original file available when the user switches to manual entry. */}
    {canWrite && extractionError && originalFile && <div className="rounded-xl border bg-card p-4 space-y-3">
      <p className="text-sm font-medium break-words">{originalFile.name}</p>
      <p role="alert" className="text-sm text-destructive">{extractionError}</p>
      <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => {
        setExtractionError("");
        setReview(createPrescriptionReview("prescription"));
      }}>Save File Manually Anyway</Button>
    </div>}
    {/* Review the visit and confirm the treatment course for each medicine. */}
    {canWrite && review && <form onSubmit={saveReviewedPrescription} className="rounded-xl border bg-muted/30 p-3 space-y-3">
      <h3 className="font-bold">{review.manualFileEntry ? "Enter visit details" : "Review & Edit visit"}</h3>
      {originalFile && <p className="text-sm text-muted-foreground break-words">{originalFile.name}</p>}
      {!review.manualFileEntry && !review.medicines.length && <p role="status" className="rounded-lg bg-primary/10 p-3 text-sm font-medium text-primary">
        No medicines prescribed — saving as an Outpatient Consultation / Visit Record
      </p>}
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
        {review.source === "prescription" && <>
          <label className="block text-sm font-medium space-y-1">Facility name
            <Input maxLength={240} value={review.facilityName} onChange={(event) => setReview({ ...review, facilityName: event.target.value })} />
          </label>
          <label className="block text-sm font-medium space-y-1">Diagnosis
            <Input maxLength={10000} value={review.diagnosis} onChange={(event) => setReview({ ...review, diagnosis: event.target.value })} />
          </label>
        </>}
        <label className="block text-sm font-medium space-y-1">Clinical notes
          <textarea maxLength={10000} className="w-full rounded-md border bg-background p-2 text-sm" rows={3}
            value={review.clinicalNotes} onChange={(event) => setReview({ ...review, clinicalNotes: event.target.value })} />
        </label>
        {/* Keep each complaint, test and instruction on its own line. */}
        {review.source === "prescription" && <>
          {([
            ["chiefComplaints", "Chief complaints"],
            ["testsAdvised", "Tests advised"],
            ["instructions", "Instructions"],
          ] as const).map(([field, label]) => <label key={field} className="block text-sm font-medium space-y-1">
            {label}
            <textarea className="w-full rounded-md border bg-background p-2 text-sm" rows={2} placeholder="One per line"
              value={review[field].join("\n")} onChange={(event) => setReview({ ...review, [field]: event.target.value.split("\n") })} />
          </label>)}
          <label className="block text-sm font-medium space-y-1">Follow-up date
            <Input type="date" value={review.followUpDate} onChange={(event) => setReview({ ...review, followUpDate: event.target.value })} />
          </label>
        </>}
        {review.medicines.map((medicine, index) => <div key={index} className="rounded-xl border bg-card p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-semibold text-sm">Medicine {index + 1}</h4>
            <Button type="button" variant="ghost" size="sm" onClick={() => setReview({ ...review, medicines: review.medicines.filter((_, position) => position !== index) })}>Remove</Button>
          </div>
          <MedicineFields medicine={medicine} onChange={(update) => updateReviewedMedicine(index, update)} />
        </div>)}
        <Button type="button" variant="outline" className="w-full" disabled={review.medicines.length >= 100} onClick={() => setReview({ ...review, medicines: [...review.medicines, emptyMedicine()] })}><Plus className="h-4 w-4" /> {review.medicines.length ? "Add another medicine" : "Add medicine"}</Button>
        <div className="flex gap-2">
          <Button type="submit" className="flex-1" disabled={busy}>{busy ? "Saving…" : review.medicines.length ? "Save medicines" : "Save visit"}</Button>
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
