"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronDown, FlaskConical, Loader2, Plus, RefreshCw, Search, Sparkles, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { handleQuotaError } from "@/lib/ai/quota-client";
import { classifyMemberBiomarkers, isReadingOutsideReferenceRange, type BiomarkerPriority, type ClassifiedBiomarker, type MemberTrendData, type SavedBiomarkerReading } from "@/lib/lab/trends";

const reportDateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

const selectClassName = "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm";

function formatReadingValue(reading: SavedBiomarkerReading) {
  return `${reading.value ?? reading.valueText ?? "Unavailable"} ${reading.unit ?? ""}`.trim();
}

type ChartReading = SavedBiomarkerReading & { timestamp: number };

function BiomarkerChartTooltip({ active, payload }: { active?: boolean; payload?: { payload?: ChartReading }[] }) {
  if (!active || !payload?.[0]?.payload) return null;
  const reading = payload[0].payload;
  return (
    <div className="max-w-64 space-y-1 rounded-lg border bg-background p-3 text-xs shadow-md">
      <p className="text-muted-foreground">{reportDateFormatter.format(new Date(reading.reportDate))}</p>
      <p className="font-semibold">{reading.originalName}</p>
      <p className="text-base font-semibold">{formatReadingValue(reading)}</p>
      <p>{reading.labName || "Laboratory not recorded"}</p>
      {(reading.refLow !== null || reading.refHigh !== null) && (
        <p className="text-muted-foreground">Reference {reading.refLow ?? "—"} to {reading.refHigh ?? "—"}</p>
      )}
    </div>
  );
}

function BiomarkerTrendChart({ readings }: { readings: SavedBiomarkerReading[] }) {
  const numericReadings = readings.filter((reading) => reading.value !== null && Number.isFinite(reading.value));
  const units = [...new Set(numericReadings.map((reading) => reading.unit?.trim() || ""))];
  const [selectedUnit, setSelectedUnit] = useState<string | null>(null);
  const latestNumericUnit = numericReadings[numericReadings.length - 1]?.unit?.trim() || "";
  const chartUnit = selectedUnit !== null && units.includes(selectedUnit) ? selectedUnit : latestNumericUnit;
  const chartReadings = numericReadings.filter((reading) => (reading.unit?.trim() || "") === chartUnit);
  const latest = readings[readings.length - 1];
  const reference = chartReadings[chartReadings.length - 1];
  const textualReadings = readings.filter((reading) => reading.value === null);
  // Plot only comparable numeric readings using the reference limits from the latest plotted result.
  const points: ChartReading[] = chartReadings.map((reading) => ({ ...reading, timestamp: new Date(reading.reportDate).getTime() }));
  const sameDate = points.length > 0 && points.every((point) => point.timestamp === points[0].timestamp);
  const dateDomain: [number | string, number | string] = sameDate
    ? [points[0].timestamp - 86400000, points[0].timestamp + 86400000]
    : ["dataMin", "dataMax"];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3">
        <div>
          <p className="text-xs text-muted-foreground">Latest reading · {reportDateFormatter.format(new Date(latest.reportDate))}</p>
          <p className="text-xl font-semibold">{formatReadingValue(latest)}</p>
        </div>
        {isReadingOutsideReferenceRange(latest) && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">Outside reference range</span>}
      </div>
      {units.length > 1 && (
        <label className="block space-y-1 text-sm font-medium">
          Chart unit
          <select className={selectClassName} value={chartUnit} onChange={(event) => setSelectedUnit(event.target.value)}>
            {units.map((unit) => <option key={unit} value={unit}>{unit || "Unit not recorded"}</option>)}
          </select>
          <span className="block text-xs font-normal text-muted-foreground">Measurements with different units are displayed separately.</span>
        </label>
      )}
      {points.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">This biomarker has no numeric results to plot. Saved results are listed below.</p>
      ) : (
        <>
          {sameDate && <p className="text-xs text-muted-foreground">Save another reading on a different date to see how this value changes over time.</p>}
          {chartUnit === "" && <p className="text-xs text-muted-foreground">Units are missing from these readings. Compare them with care.</p>}
          <div className="h-64 w-full min-w-0" role="group" aria-label={`Trend chart for ${latest.canonicalName}`}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <LineChart data={points} margin={{ top: 16, right: 20, bottom: 6, left: 0 }}>
                <CartesianGrid stroke="currentColor" strokeOpacity={0.12} vertical={false} />
                <XAxis dataKey="timestamp" type="number" scale="time" domain={dateDomain} tickFormatter={(date) => reportDateFormatter.format(date)} tick={{ fontSize: 10, fill: "currentColor" }} minTickGap={24} />
                <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "currentColor" }} width={48} />
                <Tooltip content={<BiomarkerChartTooltip />} />
                {reference.refLow !== null && <ReferenceLine y={reference.refLow} stroke="#d97706" strokeDasharray="4 4" ifOverflow="extendDomain" />}
                {reference.refHigh !== null && <ReferenceLine y={reference.refHigh} stroke="#d97706" strokeDasharray="4 4" ifOverflow="extendDomain" />}
                <Line type="linear" dataKey="value" name={latest.canonicalName} stroke="#0d9488" strokeWidth={2.5} dot={{ r: 4 }} activeDot={{ r: 6 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>{points.length} numeric {points.length === 1 ? "reading" : "readings"} · {chartUnit || "Unit not recorded"}</span>
            {(reference.refLow !== null || reference.refHigh !== null) && <span className="text-amber-700 dark:text-amber-300">Dashed lines · Latest reference {reference.refLow ?? "—"} to {reference.refHigh ?? "—"}</span>}
          </div>
        </>
      )}
      {textualReadings.length > 0 && (
        <details className="rounded-lg border p-3 text-sm" open={points.length === 0}>
          <summary className="cursor-pointer font-medium">{textualReadings.length} non-numeric {textualReadings.length === 1 ? "result" : "results"}</summary>
          <ul className="mt-2 divide-y">
            {textualReadings.map((reading) => (
              <li key={reading.id} className="space-y-1 py-2">
                <p className="font-medium">{formatReadingValue(reading)}</p>
                <p className="text-xs text-muted-foreground">{reportDateFormatter.format(new Date(reading.reportDate))} · {reading.originalName} · {reading.labName || "Laboratory not recorded"}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function MemberBiomarkerInsights({ memberId }: { memberId: string }) {
  const [data, setData] = useState<(MemberTrendData & { accessRole: "OWNER" | "EDITOR" | "VIEWER" }) | null>(null);
  const [error, setError] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function loadMemberTrends() {
      try {
        const response = await fetch(`/api/lab-insights/trends?memberId=${encodeURIComponent(memberId)}`, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Couldn't load biomarker trends.");
        if (!controller.signal.aborted) setData(result);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Couldn't load biomarker trends.");
      }
    }
    loadMemberTrends();
    return () => controller.abort();
  }, [memberId, reloadCount]);

  function reloadMemberTrends() {
    setData(null);
    setError("");
    setReloadCount((count) => count + 1);
  }

  // AI is requested only on demand. Keep the previous cached result visible while refreshing.
  async function analyzeMemberTrends() {
    if (!data || data.accessRole === "VIEWER") return;
    setIsAnalyzing(true);
    setError("");
    try {
      const response = await fetch("/api/lab-insights/trends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId, forceRefresh: Boolean(data?.insight) }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (handleQuotaError(result)) return;
        throw new Error(result.error || "Couldn't analyze trends.");
      }
      setData(result);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn't analyze trends.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  if (!data) return error ? (
    <div className="space-y-2">
      <p className="text-sm text-destructive" role="alert">{error}</p>
      <Button variant="outline" size="sm" onClick={reloadMemberTrends}>Retry loading trends</Button>
    </div>
  ) : <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Loading saved biomarkers...</p>;

  if (!data.readingCount) {
    return (
      <section className="rounded-2xl border border-dashed border-border bg-card p-5 text-center space-y-3">
        <FlaskConical className="mx-auto h-8 w-8 text-primary" />
        <h2 className="text-base font-bold">No saved biomarkers yet</h2>
        <p className="text-sm text-muted-foreground">{data.accessRole === "VIEWER" ? "Saved lab results will appear here when available." : "Upload a lab report to see this member’s results and track changes over time."}</p>
        {data.accessRole !== "VIEWER" && <Link href={`/lab-insights?memberId=${encodeURIComponent(memberId)}`} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
          <Plus className="h-4 w-4" /> Upload First Lab Report
        </Link>}
      </section>
    );
  }

  const buckets = classifyMemberBiomarkers(data.groups);

  return (
    <section className="min-w-0 space-y-5" aria-label="Member lab insights">
      {/* Clinical summary comes first and uses the saved analysis until refreshed. */}
      <ClinicalSummaryCard data={data} canAnalyze={data.accessRole !== "VIEWER"} isAnalyzing={isAnalyzing} onAnalyze={analyzeMemberTrends} />
      {error && <p role="alert" className="text-sm text-destructive">{error} <button className="underline" onClick={reloadMemberTrends}>Reload trends</button></p>}
      {/* Deterministic priority groups keep the latest out-of-range results visible. */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold tracking-tight">Biomarker priorities</h2>
          <span className="text-xs tabular-nums text-muted-foreground">{Object.values(buckets).flat().length} markers</span>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">Priority uses the latest reference limits. Changes over 5% toward a boundary or toward the middle of the range help identify trends.</p>
        {(["needsAttention", "degraded", "improved"] as const).map((priority) => (
          <BiomarkerPrioritySection key={priority} priority={priority} markers={buckets[priority]} />
        ))}
        {/* Normal results stay collapsed. Unknown ranges are listed separately. */}
        <NormalBiomarkersSection markers={buckets.stable} />
      </div>
    </section>
  );
}

function ClinicalSummaryCard({ data, canAnalyze, isAnalyzing, onAnalyze }: { data: MemberTrendData; canAnalyze: boolean; isAnalyzing: boolean; onAnalyze: () => void }) {
  const insight = data.insight;
  return (
    <section className="overflow-hidden rounded-2xl border border-teal-700/25 bg-card shadow-sm">
      <div className="bg-gradient-to-br from-teal-950 to-emerald-900 p-4 text-white sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight"><Sparkles className="h-5 w-5 text-teal-200" /> AI Clinical Summary</h2>
            <p className="text-xs text-teal-100/80">{data.readingCount} saved {data.readingCount === 1 ? "reading" : "readings"}{insight ? ` · Analyzed ${new Date(insight.updatedAt).toLocaleDateString("en-IN", { dateStyle: "medium" })}` : ""}</p>
          </div>
        </div>
        {canAnalyze && <Button className="mt-4 w-full bg-white text-teal-950 hover:bg-teal-50 sm:w-auto" disabled={isAnalyzing} onClick={onAnalyze}>
          {isAnalyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {isAnalyzing ? "Analyzing results…" : insight ? "Refresh AI Analysis" : "Generate AI Analysis"}
        </Button>}
      </div>
      <div className="space-y-3 p-4">
        {!insight ? <p className="text-sm text-muted-foreground">{canAnalyze ? "Generate an analysis of saved lab results, possible patterns and questions to discuss with your doctor." : "A saved AI analysis will appear here once the profile owner or Co-Manager generates one."}</p> : (
          <>
            {insight.isStale && <p className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">New or edited readings are available.{canAnalyze ? " Refresh to include the latest results." : " The saved summary may be out of date."}</p>}
            {([
              ["Possible correlations", insight.summary.correlations],
              ["Worsened", insight.summary.worsened],
              ["Improved", insight.summary.improved],
              ["Stable", insight.summary.stable],
            ] as const).filter(([, items]) => items.length > 0).map(([title, items]) => (
              <div key={title} className="space-y-1 border-l-2 border-teal-600/40 pl-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</h3>
                <ul className="list-disc space-y-1 pl-4 text-sm leading-relaxed">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">{insight.summary.limitations}</p>
            <details className="group rounded-xl border bg-muted/30 p-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                Questions for Doctor <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed">{insight.summary.doctorQuestions.map((question, index) => <li key={index}>{question}</li>)}</ol>
            </details>
          </>
        )}
        <p className="text-xs text-muted-foreground">AI-generated insights are for informational purposes. Discuss results with your doctor.</p>
      </div>
    </section>
  );
}

const priorityStyles = {
  needsAttention: { label: "Needs Attention", color: "text-red-700 dark:text-red-300", border: "border-l-red-500", stroke: "#dc2626", empty: "No latest readings flagged outside their reference limits." },
  degraded: { label: "Degraded", color: "text-amber-700 dark:text-amber-300", border: "border-l-amber-500", stroke: "#d97706", empty: "No meaningful movement toward a reference boundary." },
  improved: { label: "Improved", color: "text-emerald-700 dark:text-emerald-300", border: "border-l-emerald-500", stroke: "#059669", empty: "No meaningful improvement detected yet." },
  stable: { label: "Normal", color: "text-teal-700 dark:text-teal-300", border: "border-l-border", stroke: "#0d9488", empty: "" },
};

function BiomarkerPrioritySection({ priority, markers }: { priority: Exclude<BiomarkerPriority, "stable">; markers: ClassifiedBiomarker[] }) {
  const style = priorityStyles[priority];
  return (
    <section className="space-y-2">
      <h3 className={`flex items-center gap-2 text-sm font-bold ${style.color}`}>
        {style.label}<span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-foreground">{markers.length}</span>
      </h3>
      {markers.length ? markers.map((marker) => <BiomarkerPriorityCard key={marker.name} marker={marker} priority={priority} />) : <p className="rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground">{style.empty}</p>}
    </section>
  );
}

function formatBiomarkerDelta(marker: ClassifiedBiomarker) {
  if (!marker.previous) return marker.readings.length === 1 ? "First report" : "No earlier report date";
  if (marker.delta === null) return "No comparable previous value";
  const signed = (value: number) => `${value > 0 ? "+" : ""}${Number(value.toFixed(2))}`;
  return `${signed(marker.delta)}${marker.latest.unit ? ` ${marker.latest.unit}` : ""}${marker.deltaPercent !== null ? ` (${signed(marker.deltaPercent)}%)` : ""} vs previous`;
}

function BiomarkerSparkline({ marker, color }: { marker: ClassifiedBiomarker; color: string }) {
  const unit = marker.latest.unit?.trim();
  const points = marker.latest.value !== null && unit ? marker.readings.filter((reading) => reading.unit?.trim() === unit && reading.value !== null && Number.isFinite(reading.value)) : [];
  if (new Set(points.map((reading) => reading.reportDate.slice(0, 10))).size < 2) return <span className="text-[10px] text-muted-foreground">{points.length ? "One date" : "No plot"}</span>;
  return (
    <div className="h-10 w-20 shrink-0 sm:w-28" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={points} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Line type="linear" dataKey="value" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function BiomarkerPriorityCard({ marker, priority }: { marker: ClassifiedBiomarker; priority: BiomarkerPriority }) {
  const [expanded, setExpanded] = useState(false);
  const style = priorityStyles[priority];
  const abnormal = priority === "needsAttention";
  const statusClass = abnormal ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200" : marker.status === "normal" ? "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200" : "bg-muted text-muted-foreground";
  return (
    <article className={`min-w-0 overflow-hidden rounded-xl border border-l-[3px] ${style.border} bg-card shadow-sm`}>
      <button type="button" className="flex w-full min-w-0 items-center gap-3 p-3 text-left hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary" aria-expanded={expanded} onClick={() => setExpanded((open) => !open)}>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="break-words text-sm font-semibold">{marker.name}</p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-base font-bold tabular-nums">{formatReadingValue(marker.latest)}</span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${statusClass}`}>{marker.status === "unknown" ? "Range unknown" : marker.status}</span>
          </div>
          <p className="break-words text-xs tabular-nums text-muted-foreground">{formatBiomarkerDelta(marker)}</p>
        </div>
        <BiomarkerSparkline marker={marker} color={style.stroke} />
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && <div className="border-t p-3"><BiomarkerTrendChart readings={marker.readings} /></div>}
    </article>
  );
}

function NormalBiomarkersSection({ markers }: { markers: ClassifiedBiomarker[] }) {
  const [query, setQuery] = useState("");
  const [normalOpen, setNormalOpen] = useState(false);
  const [unknownOpen, setUnknownOpen] = useState(false);
  const normal = markers.filter((marker) => marker.status === "normal");
  const unknown = markers.filter((marker) => marker.status !== "normal");
  const filteredNormal = normal.filter((marker) => `${marker.name} ${marker.latest.originalName}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <details className="group rounded-xl border bg-card p-3" onToggle={(event) => setNormalOpen(event.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
          View All {normal.length} Normal Markers <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        {normalOpen && <div className="mt-3 space-y-2">
          {normal.length > 0 && <label className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2"><Search className="h-4 w-4 text-muted-foreground" /><input className="min-w-0 flex-1 bg-transparent text-sm outline-none" aria-label="Search normal markers" placeholder="Search normal markers" value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
          {filteredNormal.map((marker) => <BiomarkerPriorityCard key={marker.name} marker={marker} priority="stable" />)}
          {!filteredNormal.length && <p className="text-xs text-muted-foreground">{normal.length ? "No matching markers." : "No normal markers recorded."}</p>}
        </div>}
      </details>
      {unknown.length > 0 && <details className="group rounded-xl border bg-card p-3" onToggle={(event) => setUnknownOpen(event.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">{unknown.length} markers with unknown reference status <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" /></summary>
        {unknownOpen && <div className="mt-3 space-y-2">{unknown.map((marker) => <BiomarkerPriorityCard key={marker.name} marker={marker} priority="stable" />)}</div>}
      </details>}
    </>
  );
}

export function TrendsAndAIInsights({ members, preferredMemberId }: { members: { id: string; name: string }[]; preferredMemberId?: string }) {
  const [selectedMemberId, setSelectedMemberId] = useState(preferredMemberId ?? "");
  const memberId = members.find((member) => member.id === selectedMemberId)?.id ?? members[0]?.id ?? "";

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><TrendingUp className="h-5 w-5 text-primary" /> Trends &amp; AI Insights</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {members.length ? (
          <>
            <label className="block space-y-1 text-sm font-medium">
              Family member
              <select className={selectClassName} value={memberId} onChange={(event) => setSelectedMemberId(event.target.value)}>
                {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
              </select>
            </label>
            <MemberBiomarkerInsights key={memberId} memberId={memberId} />
          </>
        ) : <p className="text-sm text-muted-foreground">Add a family member to track their biomarkers.</p>}
      </CardContent>
    </Card>
  );
}
