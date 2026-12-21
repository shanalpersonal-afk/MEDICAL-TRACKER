"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, ChevronDown, Droplets, HeartPulse, Plus, Trash2, Weight, Wind } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  SUGAR_TYPES, VITAL_CONFIG, vitalInputSchema,
  type ScalarVitalType, type VitalInput, type VitalReading, type VitalType,
} from "@/app/api/members/[id]/vitals/vitals-model";

export function useHomeVitals(memberId: string) {
  const endpoint = `/api/members/${encodeURIComponent(memberId)}/vitals`;
  const [vitals, setVitals] = useState<VitalReading[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((previous) => previous + 1);

  useEffect(() => {
    const controller = new AbortController();
    let requestNumber = 0;
    async function loadVitals() {
      const currentRequest = ++requestNumber;
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Couldn't load home vitals.");
        if (!controller.signal.aborted && currentRequest === requestNumber) {
          setVitals(result.vitals);
          setError("");
        }
      } catch (error) {
        if (!controller.signal.aborted && currentRequest === requestNumber) {
          setVitals([]);
          setError(error instanceof Error ? error.message : "Couldn't load home vitals.");
        }
      } finally {
        if (!controller.signal.aborted && currentRequest === requestNumber) setLoading(false);
      }
    }
    void loadVitals();
    window.addEventListener("focus", loadVitals);
    return () => {
      controller.abort();
      window.removeEventListener("focus", loadVitals);
    };
  }, [endpoint, revision]);

  async function saveVital(reading: VitalInput) {
    const response = await fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reading),
    });
    const result = await response.json();
    if (response.status === 403) reload();
    if (!response.ok) throw new Error(result.error || "Couldn't save reading.");
    reload();
  }

  async function deleteVital(vitalId: string) {
    const response = await fetch(`${endpoint}?vitalId=${encodeURIComponent(vitalId)}`, { method: "DELETE" });
    const result = await response.json();
    if (response.status === 403) reload();
    if (!response.ok) throw new Error(result.error || "Couldn't delete reading.");
    reload();
  }

  return { vitals, loading, error, reload, saveVital, deleteVital };
}

type VitalGroup = "bp" | "sugar" | "weight" | "pulse" | "spo2";
const GROUPS: { type: VitalGroup; label: string; icon: typeof Activity }[] = [
  { type: "bp", label: "Blood pressure", icon: HeartPulse },
  { type: "sugar", label: "Blood sugar", icon: Droplets },
  { type: "weight", label: "Weight", icon: Weight },
  { type: "pulse", label: "Pulse", icon: Activity },
  { type: "spo2", label: "SpO₂", icon: Wind },
];

const FORM_TABS = [
  { type: "bp", label: "Blood Pressure" },
  { type: "sugar", label: "Blood Sugar" },
  { type: "other", label: "Weight / Other" },
] as const;
const OTHER_TYPES = ["weight", "pulse", "spo2"] as const;
type FormTab = typeof FORM_TABS[number]["type"];

function localDateTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function formatReadingDate(date: string | number, includeTime = false) {
  return new Date(date).toLocaleString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
    ...(includeTime ? { hour: "numeric", minute: "2-digit" } : {}),
  });
}

function formatReadingValue(reading: VitalReading) {
  return reading.type === "bp" ? `${reading.value.systolic}/${reading.value.diastolic}` : reading.value.toString();
}

function isSugarReading(type: VitalType) {
  return type === "sugar" || type === "fasting_sugar" || type === "pp_sugar" || type === "random_sugar";
}

// Keep the common logging path to two numeric inputs and a single Save action.
export function LogVitalDialog({ memberName, saveVital }: {
  memberName: string; saveVital: (reading: VitalInput) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<FormTab>("bp");
  const [sugarType, setSugarType] = useState<typeof SUGAR_TYPES[number]>("fasting_sugar");
  const [otherType, setOtherType] = useState<typeof OTHER_TYPES[number]>("weight");
  const [firstValue, setFirstValue] = useState("");
  const [secondValue, setSecondValue] = useState("");
  const [recordedAt, setRecordedAt] = useState(() => localDateTime(new Date()));
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submission = useRef<{ signature: string; id: string } | null>(null);
  const selectedType: "bp" | ScalarVitalType = tab === "bp" ? "bp" : tab === "sugar" ? sugarType : otherType;
  const config = VITAL_CONFIG[selectedType];

  function resetValues() {
    setFirstValue("");
    setSecondValue("");
    setError("");
  }

  function changeOpen(next: boolean) {
    if (saving) return;
    if (next) {
      resetValues();
      setRecordedAt(localDateTime(new Date()));
      setNotes("");
      submission.current = null;
    }
    setOpen(next);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const readingDate = new Date(recordedAt);
    if (!recordedAt || !Number.isFinite(readingDate.getTime())) {
      setError("Enter a valid reading date and time.");
      return;
    }
    if (!firstValue.trim() || (selectedType === "bp" && !secondValue.trim())) {
      setError(selectedType === "bp" ? "Enter both systolic and diastolic pressure." : "Enter a reading.");
      return;
    }
    const details = { recordedAt: readingDate.toISOString(), notes };
    const parsed = vitalInputSchema.safeParse(selectedType === "bp"
      ? { ...details, type: "bp", systolic: Number(firstValue), diastolic: Number(secondValue) }
      : { ...details, type: selectedType, value: Number(firstValue) });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue?.code === "custom" ? issue.message : selectedType === "bp"
        ? "Enter whole numbers for systolic (1–350) and diastolic (1–250)."
        : "Enter a valid reading and a short note.");
      return;
    }
    const signature = JSON.stringify(parsed.data);
    if (submission.current?.signature !== signature) submission.current = { signature, id: crypto.randomUUID() };
    setSaving(true);
    setError("");
    try {
      await saveVital({ ...parsed.data, id: submission.current.id });
      setOpen(false);
      toast.success("Vital recorded");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn't save the reading.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={<Button className="min-h-11 h-auto w-full rounded-xl bg-white/10 px-2 py-2.5 text-sm font-bold text-white border border-white/25 hover:bg-white/20" />}>
        <Plus className="h-4 w-4 shrink-0" /> Log Vital
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle>Log {memberName.split(" ")[0]}&apos;s vital</DialogTitle></DialogHeader>
        <form className="space-y-4" onSubmit={handleSubmit} noValidate>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Vital category">
            {FORM_TABS.map((item) => (
              <button key={item.type} type="button" aria-pressed={tab === item.type} disabled={saving}
                className={`min-h-11 rounded-lg p-1.5 text-xs font-semibold transition-colors ${tab === item.type ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}
                onClick={() => { setTab(item.type); resetValues(); }}>{item.label}</button>
            ))}
          </div>
          {tab !== "bp" && (
            <div className="flex flex-wrap gap-2" role="group" aria-label={tab === "sugar" ? "Blood sugar timing" : "Vital type"}>
              {(tab === "sugar" ? SUGAR_TYPES : OTHER_TYPES).map((type) => (
                <button key={type} type="button" aria-pressed={selectedType === type} disabled={saving}
                  className={`min-h-10 flex-1 whitespace-nowrap rounded-full border px-2.5 py-2 text-xs font-semibold ${selectedType === type ? "border-teal-600 bg-teal-600/10 text-foreground" : "border-border text-muted-foreground"}`}
                  onClick={() => {
                    if (type === "fasting_sugar" || type === "pp_sugar" || type === "random_sugar") setSugarType(type);
                    else setOtherType(type);
                    resetValues();
                  }}>{VITAL_CONFIG[type].label}</button>
              ))}
            </div>
          )}
          <div className={`grid gap-3 ${selectedType === "bp" ? "grid-cols-2" : "grid-cols-1"}`}>
            <div className="space-y-1.5">
              <Label htmlFor="vital-first">{selectedType === "bp" ? "Systolic" : tab === "sugar" ? "Glucose" : config.label} ({config.unit})</Label>
              <Input id="vital-first" type="number" inputMode={selectedType === "bp" ? "numeric" : "decimal"}
                step={selectedType === "bp" ? 1 : "any"} min={selectedType === "bp" ? 1 : VITAL_CONFIG[selectedType].min}
                max={selectedType === "bp" ? 350 : VITAL_CONFIG[selectedType].max}
                className="h-14 text-xl md:text-xl tabular-nums" value={firstValue} disabled={saving} required
                placeholder={selectedType === "bp" ? "120" : "Enter value"} onChange={(event) => setFirstValue(event.target.value)} />
            </div>
            {selectedType === "bp" && <div className="space-y-1.5">
              <Label htmlFor="vital-second">Diastolic (mmHg)</Label>
              <Input id="vital-second" type="number" inputMode="numeric" min={1} max={250} step={1}
                className="h-14 text-xl md:text-xl tabular-nums" value={secondValue} disabled={saving} required placeholder="80"
                onChange={(event) => setSecondValue(event.target.value)} />
            </div>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="vital-time">Recorded on</Label>
            <Input id="vital-time" type="datetime-local" className="min-w-0 w-full h-11 text-base" value={recordedAt}
              onChange={(event) => setRecordedAt(event.target.value)} disabled={saving} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="vital-note">Note <span className="text-muted-foreground font-normal">(optional)</span></Label>
            <Input id="vital-note" maxLength={240} className="h-11 text-base" placeholder="e.g. Before breakfast" value={notes}
              onChange={(event) => setNotes(event.target.value)} disabled={saving} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full h-12 rounded-xl font-semibold" disabled={saving}>{saving ? "Saving…" : "Save reading"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Render each sugar timing in its own series and both BP numbers on the same time axis.
function VitalTrendChart({ group, readings }: { group: VitalGroup; readings: VitalReading[] }) {
  const data = readings.map((reading) => ({
    time: new Date(reading.recordedAt).getTime(),
    ...(reading.type === "bp" ? reading.value : { [reading.type]: reading.value }),
  }));
  const series = group === "bp"
    ? [{ key: "systolic", label: "Systolic", color: "#dc6b51" }, { key: "diastolic", label: "Diastolic", color: "#0d9488" }]
    : group === "sugar"
      ? [
        { key: "fasting_sugar", label: "Fasting", color: "#0d9488" },
        { key: "pp_sugar", label: "PP", color: "#d97706" },
        { key: "random_sugar", label: "Random", color: "#6366f1" },
        { key: "sugar", label: "Timing unspecified", color: "#64748b" },
      ].filter((series) => readings.some((reading) => reading.type === series.key))
      : [{ key: group, label: VITAL_CONFIG[group].label, color: "#0d9488" }];
  const first = data[0].time;
  const last = data[data.length - 1].time;
  const domain = first === last ? [first - 3_600_000, last + 3_600_000] : [first, last];
  const unit = VITAL_CONFIG[group].unit;
  const label = group === "sugar" ? "Blood sugar" : VITAL_CONFIG[group].label;
  return (
    <div className="h-56 w-full min-w-0" role="group" aria-label={`${label} trend in ${unit}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="currentColor" strokeOpacity={0.12} />
          <XAxis dataKey="time" type="number" scale="time" domain={domain} tickCount={3} minTickGap={24}
            tickFormatter={(value) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} tick={{ fontSize: 10, fill: "currentColor" }} />
          <YAxis width={42} domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "currentColor" }} />
          <Tooltip labelFormatter={(value) => formatReadingDate(Number(value), true)}
            contentStyle={{ background: "var(--card)", color: "var(--card-foreground)", borderColor: "var(--border)", borderRadius: 12, fontSize: 12 }} />
          {(group === "bp" || group === "sugar") && <Legend wrapperStyle={{ fontSize: 11 }} />}
          {series.map(({ key, label, color }) => (
            <Line key={key} type="linear" dataKey={key} name={label} unit={` ${unit}`} stroke={color} strokeWidth={2}
              dot={{ r: 3, fill: color }} activeDot={{ r: 5 }} connectNulls isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function HomeVitalsCard({ data, canWrite }: { data: ReturnType<typeof useHomeVitals>; canWrite: boolean }) {
  const [expanded, setExpanded] = useState<VitalGroup | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function handleDelete(reading: VitalReading) {
    if (!canWrite || deletingId || !window.confirm(`Delete the ${formatReadingValue(reading)} ${reading.unit} reading?`)) return;
    setDeletingId(reading.id);
    try {
      await data.deleteVital(reading.id);
      toast.success("Reading deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't delete reading.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-card overflow-hidden" aria-labelledby="home-vitals-heading">
      <div className="flex items-center gap-2.5 px-4 py-3.5 border-b border-border/70">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-600/10 text-teal-700 dark:text-teal-300"><Activity className="h-5 w-5" /></div>
        <h2 id="home-vitals-heading" className="font-bold text-base">Home Vitals</h2>
      </div>
      {data.loading ? <p className="p-4 text-sm text-muted-foreground" role="status">Loading readings…</p>
        : data.error ? <div className="p-4 space-y-2"><p role="alert" className="text-sm text-muted-foreground">{data.error}</p><Button size="sm" variant="outline" onClick={data.reload}>Retry</Button></div>
        : <div className="divide-y divide-border/70">
          {GROUPS.map(({ type, label, icon: Icon }) => {
            const readings = data.vitals.filter((reading) => type === "sugar" ? isSugarReading(reading.type) : reading.type === type);
            const latest = readings.at(-1);
            const open = expanded === type;
            return (
              <div key={type}>
                <button type="button" aria-expanded={open} aria-controls={`vital-trend-${type}`} onClick={() => setExpanded(open ? null : type)}
                  className="flex w-full min-h-[72px] items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
                  <Icon className="h-5 w-5 shrink-0 text-teal-700 dark:text-teal-300" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{label}</p>
                    {latest && <p className="text-[11px] text-muted-foreground">{formatReadingDate(latest.recordedAt)}{type === "sugar" ? ` · ${VITAL_CONFIG[latest.type].label}` : ""}</p>}
                  </div>
                  <div className="shrink-0 text-right">
                    {latest ? <p className="font-bold text-lg tabular-nums leading-tight">{formatReadingValue(latest)} <span className="font-normal text-[11px] text-muted-foreground">{latest.unit}</span></p> : <p className="text-xs text-muted-foreground">No reading</p>}
                  </div>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
                </button>
                {open && <div id={`vital-trend-${type}`} className="border-t border-border/50 bg-muted/20 px-3 pb-3 pt-2">
                  {readings.length === 0 ? <p className="py-5 text-center text-sm text-muted-foreground">{canWrite ? "Tap + Log Vital to add a reading." : "No saved readings yet."}</p>
                    : <>
                      <VitalTrendChart group={type} readings={readings} />
                      <h3 className="px-1 pb-1 text-xs font-semibold text-muted-foreground">Recent readings</h3>
                      <ul className="divide-y divide-border/70 rounded-xl border bg-card px-3">
                        {readings.slice(-8).reverse().map((reading) => (
                          <li key={reading.id} className="flex items-center gap-2 py-2.5">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold tabular-nums">{formatReadingValue(reading)} <span className="text-xs font-normal text-muted-foreground">{reading.unit}{type === "sugar" ? ` · ${VITAL_CONFIG[reading.type].label}` : ""}</span></p>
                              <p className="text-[11px] text-muted-foreground">{formatReadingDate(reading.recordedAt, true)}</p>
                              {reading.notes && <p className="mt-0.5 text-xs text-muted-foreground break-words whitespace-pre-wrap">{reading.notes}</p>}
                            </div>
                            {canWrite && <Button size="icon" variant="ghost" className="h-10 w-10 shrink-0 text-destructive" disabled={deletingId !== null}
                              aria-label={`Delete ${formatReadingValue(reading)} ${reading.unit} reading`} onClick={() => void handleDelete(reading)}><Trash2 className="h-4 w-4" /></Button>}
                          </li>
                        ))}
                      </ul>
                    </>}
                </div>}
              </div>
            );
          })}
        </div>}
    </section>
  );
}
