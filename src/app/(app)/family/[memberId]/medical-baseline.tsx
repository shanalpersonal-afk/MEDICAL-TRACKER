"use client";

import { useId, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { normalizeBaselineEntries, type MedicalBaseline } from "@/app/api/members/medical-baseline";

const baselineGroups = [
  {
    field: "allergies",
    label: "Allergies",
    color: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
    suggestions: ["Penicillin", "Sulfa drugs"],
    example: "Add an allergy",
  },
  {
    field: "chronicConditions",
    label: "Chronic Conditions",
    color: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
    suggestions: ["Diabetes", "Hypertension", "Hypothyroid", "Asthma"],
    example: "Add a condition",
  },
  {
    field: "pastSurgeries",
    label: "Past Surgeries",
    color: "bg-muted text-foreground",
    suggestions: [],
    example: "Cataract Right Eye (2023)",
  },
] as const;

type BaselineField = keyof MedicalBaseline;
const emptyInputs = { allergies: "", chronicConditions: "", pastSurgeries: "" };

export function MedicalBaselineStrip({ memberId, baseline, canWrite, reload }: {
  memberId: string;
  baseline: MedicalBaseline;
  canWrite: boolean;
  reload: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [draft, setDraft] = useState(baseline);
  const [inputs, setInputs] = useState(emptyInputs);
  const [saving, setSaving] = useState(false);
  const hasEntries = baselineGroups.some(({ field }) => baseline[field].length > 0);

  function openBaselineEditor() {
    setDraft(baseline);
    setInputs(emptyInputs);
    dialog.current?.showModal();
  }

  function addBaselineEntry(field: BaselineField, entry: string) {
    setDraft(current => ({ ...current, [field]: normalizeBaselineEntries([...current[field], entry]) }));
  }

  function addCustomEntry(field: BaselineField) {
    addBaselineEntry(field, inputs[field]);
    setInputs(current => ({ ...current, [field]: "" }));
  }

  function removeBaselineEntry(field: BaselineField, entry: string) {
    setDraft(current => ({ ...current, [field]: current[field].filter(value => value !== entry) }));
  }

  // Include text still in the inputs when Save is tapped.
  async function saveMedicalBaseline() {
    if (saving) return;
    const changes: Partial<MedicalBaseline> = {};
    for (const { field } of baselineGroups) {
      const entries = normalizeBaselineEntries([...draft[field], inputs[field]]);
      if (JSON.stringify(entries) !== JSON.stringify(baseline[field])) changes[field] = entries;
    }
    if (!Object.keys(changes).length) {
      dialog.current?.close();
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`/api/members/${encodeURIComponent(memberId)}/baseline`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      if (!response.ok) throw new Error("Could not save baseline");
      dialog.current?.close();
      reload();
      toast.success("Medical Baseline saved");
    } catch {
      toast.error("Could not save Medical Baseline. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!hasEntries && !canWrite) return null;

  return (
    <div className="mb-3">
      {/* Keep the read-only history visible even on shared profiles. */}
      {hasEntries ? (
        <section className="space-y-1.5 rounded-xl border bg-card px-3 py-2 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Medical Baseline</h2>
            {canWrite && (
              <button type="button" aria-haspopup="dialog" onClick={openBaselineEditor}
                className="rounded-lg px-2 py-1 font-semibold text-primary hover:bg-muted">Edit</button>
            )}
          </div>
          {baselineGroups.map(({ field, label, color }) => baseline[field].length > 0 && (
            <div key={field} className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium text-muted-foreground">{label}</span>
              {baseline[field].map(entry => (
                <span key={entry} className={`max-w-full break-words rounded-full px-2 py-1 font-medium ${color}`}>
                  {entry}
                </span>
              ))}
            </div>
          ))}
        </section>
      ) : (
        <button type="button" aria-haspopup="dialog" onClick={openBaselineEditor}
          className="inline-flex items-center gap-1 rounded-full border px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted">
          <Plus className="h-4 w-4" /> Add Allergies / Conditions / Surgeries
        </button>
      )}

      {canWrite && (
        <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { if (saving) event.preventDefault(); }}
          className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border bg-card p-5 text-card-foreground shadow-xl backdrop:bg-black/50">
          <div className="flex items-center justify-between">
            <h2 id={titleId} className="text-lg font-bold">Medical Baseline</h2>
            <button type="button" aria-label="Close" disabled={saving} onClick={() => dialog.current?.close()}
              className="rounded-full p-2 hover:bg-muted"><X className="h-4 w-4" /></button>
          </div>
          <fieldset disabled={saving} className="mt-3 space-y-5">
            {baselineGroups.map(({ field, label, color, suggestions, example }) => (
              <div key={field} className="space-y-2">
                <label htmlFor={titleId + field} className="text-sm font-semibold">{label}</label>
                <div className="flex gap-2">
                  <input id={titleId + field} value={inputs[field]} placeholder={example}
                    className="min-w-0 flex-1 rounded-lg border bg-background px-3 py-2 text-sm"
                    onChange={event => setInputs({ ...inputs, [field]: event.target.value })}
                    onKeyDown={event => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        addCustomEntry(field);
                      }
                    }} />
                  <button type="button" disabled={!inputs[field].trim()} onClick={() => addCustomEntry(field)}
                    className="rounded-lg border px-3 text-sm font-medium disabled:opacity-50">Add</button>
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {draft[field].map(entry => (
                    <button key={entry} type="button" aria-label={`Remove ${entry}`}
                      onClick={() => removeBaselineEntry(field, entry)}
                      className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1.5 ${color}`}>
                      <span className="break-words">{entry}</span><X className="h-3.5 w-3.5 shrink-0" />
                    </button>
                  ))}
                  {suggestions.filter(item => !draft[field].some(entry => entry.toLowerCase() === item.toLowerCase()))
                    .map(item => (
                      <button key={item} type="button" onClick={() => addBaselineEntry(field, item)}
                        className="rounded-full border px-2.5 py-1.5 hover:bg-muted">+ {item}</button>
                    ))}
                </div>
              </div>
            ))}
            <button type="button" onClick={saveMedicalBaseline}
              className="w-full rounded-xl bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60">
              {saving ? "Saving…" : "Save"}
            </button>
          </fieldset>
        </dialog>
      )}
    </div>
  );
}
