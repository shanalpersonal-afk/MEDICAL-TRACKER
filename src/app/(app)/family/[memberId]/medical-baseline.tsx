"use client";

import { useId, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { normalizeBaselineEntries, type MedicalBaseline } from "@/app/api/members/medical-baseline";

const baselineGroups = [
  {
    field: "chronicConditions",
    label: "Chronic Conditions",
    color: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
    suggestions: [
      "Diabetes", "Hypertension", "Hypothyroid", "Asthma", "Heart Disease",
      "Kidney Disease", "Thyroid", "High Cholesterol", "Arthritis", "COPD",
    ],
    example: "Add custom condition...",
  },
  {
    field: "allergies",
    label: "Allergies",
    color: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
    suggestions: ["Penicillin", "Sulfa drugs", "Dust", "Pollen", "Peanuts", "Shellfish", "Latex", "Milk", "Eggs", "Other"],
    example: "Add custom allergy...",
  },
  {
    field: "pastSurgeries",
    label: "Past Surgeries",
    color: "bg-muted text-foreground",
    suggestions: [],
    example: "Add custom surgery...",
  },
] as const;

const emptyInputs = { allergies: "", chronicConditions: "", pastSurgeries: "" };

export function useBaselineEditor(baseline: MedicalBaseline) {
  const inputId = useId();
  const [original, setOriginal] = useState(baseline);
  const [draft, setDraft] = useState(baseline);
  const [inputs, setInputs] = useState(emptyInputs);

  function reset() {
    setOriginal(baseline);
    setDraft(baseline);
    setInputs(emptyInputs);
  }

  function changes() {
    const changes: Partial<MedicalBaseline> = {};
    for (const { field } of baselineGroups) {
      // Include text still in the input when the user saves.
      const entries = normalizeBaselineEntries([...draft[field], inputs[field]]);
      if (JSON.stringify(entries) !== JSON.stringify(original[field])) changes[field] = entries;
    }
    return changes;
  }

  const fields = baselineGroups.map(({ field, label, color, suggestions, example }) => {
    const presets: readonly string[] = suggestions;
    const selected = new Set(draft[field].map(entry => entry.toLowerCase()));
    const isPreset = (entry: string) => presets.some(item => item.toLowerCase() === entry.toLowerCase());

    function toggle(entry: string) {
      const key = entry.toLowerCase();
      const entries = selected.has(key)
        ? draft[field].filter(value => value.toLowerCase() !== key)
        : [...draft[field], entry];
      setDraft({ ...draft, [field]: entries });
    }

    // Enter and + Add turn typed text into a chip using the same rules as Save.
    function addCustomEntry() {
      setDraft({ ...draft, [field]: normalizeBaselineEntries([...draft[field], inputs[field]]) });
      setInputs({ ...inputs, [field]: "" });
    }

    return (
      <div key={field} className="space-y-2">
        <label htmlFor={inputId + field} className="text-sm font-semibold">{label}</label>
        <div className="flex flex-wrap gap-1.5 text-sm">
          {presets.map(item => {
            const active = selected.has(item.toLowerCase());
            return (
              <button key={item} type="button" aria-pressed={active} onClick={() => toggle(item)}
                className={`rounded-full border px-3 py-1.5 ${active ? color : "hover:bg-muted"}`}>
                {item}
              </button>
            );
          })}
          {draft[field].filter(entry => !isPreset(entry)).map(entry => (
            <button key={entry} type="button" aria-label={`Remove ${entry}`} onClick={() => toggle(entry)}
              className={`inline-flex max-w-full items-center gap-1 rounded-full px-3 py-1.5 ${color}`}>
              <span className="break-words">{entry}</span><X className="h-4 w-4 shrink-0" />
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input id={inputId + field} value={inputs[field]} placeholder={example}
            className="min-w-0 flex-1 rounded-lg border bg-background px-3 py-2 text-sm"
            onChange={event => setInputs({ ...inputs, [field]: event.target.value })}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                addCustomEntry();
              }
            }} />
          <button type="button" disabled={!inputs[field].trim()} onClick={addCustomEntry}
            className="rounded-lg border px-3 text-sm font-medium disabled:opacity-50">+ Add</button>
        </div>
      </div>
    );
  });

  return { fields, changes, reset };
}

export function MedicalBaselineStrip({ memberId, baseline, canWrite, reload }: {
  memberId: string;
  baseline: MedicalBaseline;
  canWrite: boolean;
  reload: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const editor = useBaselineEditor(baseline);
  const [saving, setSaving] = useState(false);
  const hasEntries = baselineGroups.some(({ field }) => baseline[field].length > 0);

  function openBaselineEditor() {
    editor.reset();
    dialog.current?.showModal();
  }

  async function saveMedicalBaseline() {
    if (saving) return;
    const changes = editor.changes();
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
            {editor.fields}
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
