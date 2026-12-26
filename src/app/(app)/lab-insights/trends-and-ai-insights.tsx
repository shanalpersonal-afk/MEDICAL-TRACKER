"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronDown, FlaskConical, Loader2, Plus, RefreshCw, Search, Sparkles, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { handleQuotaError } from "@/lib/ai/quota-client";
import { classifyMemberBiomarkers, groupBiomarkersByClinicalPanel, getBiomarkerReadingStatus, isReadingOutsideReferenceRange, type BiomarkerClinicalPanel, type BiomarkerPriority, type ClassifiedBiomarker, type MemberTrendData, type SavedBiomarkerReading } from "@/lib/lab/trends";

const reportDateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

const shortReportDateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "2-digit", timeZone: "UTC",
});
const reportMonthFormatter = new Intl.DateTimeFormat("en-GB", {
  month: "short", year: "2-digit", timeZone: "UTC",
});

function formatShortReportDate(date: string, monthOnly = false) {
  return (monthOnly ? reportMonthFormatter : shortReportDateFormatter)
    .format(new Date(date)).replace(/(\d{2})$/, "'$1");
}

function formatReferenceRange(reading: SavedBiomarkerReading) {
  const { refLow, refHigh, unit } = reading;
  if (refLow === null && refHigh === null) return "Reference range unavailable";
  const range = refLow === null ? `≤ ${refHigh}` : refHigh === null ? `≥ ${refLow}` : `${refLow}–${refHigh}`;
  return `Reference ${range}${unit ? ` ${unit}` : ""}`;
}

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
      <p className="text-muted-foreground">{formatReferenceRange(reading)}</p>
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
  // Plot only comparable numeric readings using the reference limits from the latest plotted result.
  const points: ChartReading[] = chartReadings.map((reading) => ({ ...reading, timestamp: new Date(reading.reportDate).getTime() }));
  const sameDate = points.length > 0 && points.every((point) => point.timestamp === points[0].timestamp);
  const dateDomain: [number | string, number | string] = sameDate
    ? [points[0].timestamp - 86400000, points[0].timestamp + 86400000]
    : ["dataMin", "dataMax"];

  // Leave room around both dashed limits and readings. A flat series needs
  // a small range of its own to keep the line centered, even at zero.
  let minimum = reference?.refLow ?? reference?.value ?? 0;
  let maximum = reference?.refHigh ?? reference?.value ?? 0;
  for (const point of points) {
    if (point.value === null) continue;
    minimum = Math.min(minimum, point.value);
    maximum = Math.max(maximum, point.value);
  }
  const padding = 0.12 * (maximum - minimum || Math.abs(minimum) || 1);
  const valueDomain: [number, number] = [minimum - padding, maximum + padding];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3">
        <div>
          <p className="text-xs text-muted-foreground">Latest reading · {reportDateFormatter.format(new Date(latest.reportDate))}</p>
          <p className="text-xl font-semibold">{formatReadingValue(latest)}</p>
          <p className="text-xs text-muted-foreground">{formatReferenceRange(latest)}</p>
          <p className="text-xs text-muted-foreground">{latest.labName || "Laboratory not recorded"}</p>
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
                <YAxis domain={valueDomain} tick={{ fontSize: 10, fill: "currentColor" }} width={48} />
                <Tooltip content={<BiomarkerChartTooltip />} />
                {reference.refLow !== null && <ReferenceLine y={reference.refLow} stroke="#d97706" strokeDasharray="4 4" ifOverflow="extendDomain" />}
                {reference.refHigh !== null && <ReferenceLine y={reference.refHigh} stroke="#d97706" strokeDasharray="4 4" ifOverflow="extendDomain" />}
                <Line type="linear" dataKey="value" name={latest.canonicalName} stroke="#0d9488" strokeWidth={2.5} dot={{ r: 4 }} activeDot={{ r: 6 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>{points.length} numeric {points.length === 1 ? "reading" : "readings"} · {chartUnit || "Unit not recorded"}</span>
            {(reference.refLow !== null || reference.refHigh !== null) && <span className="text-amber-700 dark:text-amber-300">Dashed lines · {formatReferenceRange(reference)}</span>}
          </div>
        </>
      )}
      <section className="rounded-lg border p-3">
        <h4 className="text-sm font-semibold">Reading history ({readings.length})</h4>
        <ul className="mt-2 divide-y">
          {[...readings].reverse().map((reading) => (
            <li key={reading.id} className="flex items-start justify-between gap-3 py-2 text-xs">
              <div className="min-w-0 space-y-1 break-words">
                <p className="font-medium">{reportDateFormatter.format(new Date(reading.reportDate))}</p>
                <p className="text-muted-foreground">{reading.originalName} · {reading.labName || "Laboratory not recorded"}</p>
              </div>
              <div className="min-w-0 space-y-1 break-words text-right">
                <p className="font-semibold tabular-nums">{formatReadingValue(reading)}</p>
                <p className="text-muted-foreground">{formatReferenceRange(reading)}</p>
                <p className="capitalize text-muted-foreground">{getBiomarkerReadingStatus(reading) === "unknown" ? "Status unknown" : getBiomarkerReadingStatus(reading)}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

type MemberClinicalTrendData = MemberTrendData & {
  accessRole: "OWNER" | "EDITOR" | "VIEWER";
  hasClinicalData: boolean;
};

export function MemberBiomarkerInsights({ memberId, renderEvolution }: {
  memberId: string;
  renderEvolution?: (buckets: ReturnType<typeof classifyMemberBiomarkers>) => React.ReactNode;
}) {
  const [data, setData] = useState<MemberClinicalTrendData | null>(null);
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
    if (!data?.hasClinicalData || data.accessRole === "VIEWER" || isAnalyzing) return;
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
  ) : <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Loading clinical insights...</p>;

  const buckets = classifyMemberBiomarkers(data.groups);

  return (
    <section className="min-w-0 space-y-5" aria-label="Member clinical insights">
      {/* The clinical summary is available even when there are no lab biomarkers. */}
      {(data.hasClinicalData || data.insight) && <ClinicalSummaryCard data={data} canAnalyze={data.accessRole !== "VIEWER" && data.hasClinicalData} isAnalyzing={isAnalyzing} onAnalyze={analyzeMemberTrends} />}
      {renderEvolution?.(buckets)}
      {error && <p role="alert" className="text-sm text-destructive">{error} <button className="underline" onClick={reloadMemberTrends}>Reload trends</button></p>}
      {data.readingCount > 0 ? <BiomarkerPanelOverview buckets={buckets} /> : (
        <section className="rounded-2xl border border-dashed border-border bg-card p-5 text-center space-y-3">
          <FlaskConical className="mx-auto h-8 w-8 text-primary" />
          <h2 className="text-base font-bold">No saved biomarkers yet</h2>
          <p className="text-sm text-muted-foreground">{data.accessRole === "VIEWER" ? "Saved lab results will appear here when available." : "Upload a lab report to see this member’s results and track changes over time."}</p>
          {data.accessRole !== "VIEWER" && <Link href={`/lab-insights?memberId=${encodeURIComponent(memberId)}`} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
            <Plus className="h-4 w-4" /> Upload First Lab Report
          </Link>}
        </section>
      )}
    </section>
  );
}

function ClinicalSummaryCard({ data, canAnalyze, isAnalyzing, onAnalyze }: { data: MemberTrendData; canAnalyze: boolean; isAnalyzing: boolean; onAnalyze: () => void }) {
  const insight = data.insight;
  const summaryGroups = insight ? [
    { title: "Possible correlations", items: insight.summary.correlations },
    { title: "Worsened", items: insight.summary.worsened },
    { title: "Improved", items: insight.summary.improved },
    { title: "Stable", items: insight.summary.stable },
  ].filter(({ items }) => items.length > 0) : [];
  const headline = summaryGroups[0];
  const remainingGroups = summaryGroups.map((group, index) => ({
    ...group, items: index === 0 ? group.items.slice(1) : group.items,
  })).filter(({ items }) => items.length > 0);
  return (
    <section className="overflow-hidden rounded-2xl border border-teal-700/25 bg-card shadow-sm">
      <div className="bg-gradient-to-br from-teal-950 to-emerald-900 p-3 text-white sm:p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight"><Sparkles className="h-5 w-5 text-teal-200" /> AI Clinical Summary</h2>
            <p className="text-xs text-teal-100/80">Labs, Scans, Home Vitals &amp; Active Medicines</p>
            {insight && <p className="text-xs text-teal-100/80">Analyzed {new Date(insight.updatedAt).toLocaleDateString("en-IN", { dateStyle: "medium" })}</p>}
          </div>
        </div>
        {canAnalyze && <Button size="sm" className="mt-3 bg-white text-teal-950 hover:bg-teal-50" disabled={isAnalyzing} onClick={onAnalyze}>
          {isAnalyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {isAnalyzing ? "Analyzing results…" : insight ? "Refresh AI Analysis" : "Generate AI Analysis"}
        </Button>}
      </div>
      <div className="space-y-2.5 p-3 sm:p-4">
        {!insight ? <p className="text-sm text-muted-foreground">{canAnalyze ? "Generate an analysis of available clinical results, possible correlations and questions to discuss with your doctor." : "A saved AI analysis will appear here once the profile owner or Co-Manager generates one."}</p> : (
          <>
            {insight.isStale && <p className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">Clinical data has changed since this analysis.{canAnalyze ? " Refresh to include the latest results." : " The saved summary may be out of date."}</p>}
            {headline && <div className="space-y-1 border-l-2 border-teal-600/40 pl-3">
              <h3 className="text-xs font-bold text-muted-foreground">{headline.title}</h3>
              <p className="text-sm leading-relaxed">{headline.items[0]}</p>
            </div>}
            {remainingGroups.length > 0 && <details className="group rounded-lg border p-2.5">
              <summary className="flex min-h-6 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                Full clinical analysis <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-3 space-y-3">
                {remainingGroups.map(({ title, items }) => (
                  <div key={title} className="space-y-1">
                    <h3 className="text-xs font-bold text-muted-foreground">{title}</h3>
                    <ul className="list-disc space-y-1 pl-4 text-sm leading-relaxed">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
                  </div>
                ))}
              </div>
            </details>}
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
  needsAttention: { label: "Needs Attention", color: "text-red-700 dark:text-red-300", empty: "No latest readings flagged outside their reference limits." },
  degraded: { label: "Degraded", color: "text-amber-700 dark:text-amber-300", empty: "No meaningful movement toward a reference boundary." },
  improved: { label: "Improved", color: "text-emerald-700 dark:text-emerald-300", empty: "No meaningful improvement detected yet." },
  stable: { label: "Stable & Normal", color: "text-teal-700 dark:text-teal-300", empty: "No stable readings recorded." },
};

const triagePriorities: BiomarkerPriority[] = ["needsAttention", "degraded", "improved", "stable"];

function BiomarkerPanelOverview({ buckets }: { buckets: Record<BiomarkerPriority, ClassifiedBiomarker[]> }) {
  const id = useId();
  const [openSections, setOpenSections] = useState<Record<BiomarkerPriority, boolean>>({
    needsAttention: buckets.needsAttention.length > 0, degraded: false, improved: false, stable: false,
  });
  const [openPanels, setOpenPanels] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState("");
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  const panels = groupBiomarkersByClinicalPanel(Object.values(buckets).flat());

  function panelId(priority: BiomarkerPriority, panel: BiomarkerClinicalPanel) {
    return `${id}-${priority}-${panel.replace(/[^a-z0-9]/gi, "-")}`;
  }

  function openClinicalPanel(panel: BiomarkerClinicalPanel) {
    const priority = triagePriorities.find((key) => buckets[key].some((marker) => marker.clinicalPanel === panel));
    if (!priority) return;
    const target = panelId(priority, panel);
    if (priority === "stable") setSearch("");
    setOpenSections((current) => ({ ...current, [priority]: true }));
    setOpenPanels((current) => new Set([...current, target]));
    setScrollTarget(target);
  }

  useEffect(() => {
    if (!scrollTarget) return;
    const header = document.getElementById(scrollTarget);
    header?.focus({ preventScroll: true });
    header?.scrollIntoView({ block: "start", behavior: "smooth" });
    setScrollTarget(null);
  }, [scrollTarget]);

  function togglePanel(target: string) {
    setOpenPanels((current) => {
      const next = new Set(current);
      if (next.has(target)) next.delete(target);
      else next.add(target);
      return next;
    });
  }

  function updateStableSearch(value: string) {
    setSearch(value);
    const matchingPanels = groupBiomarkersByClinicalPanel(filterBiomarkerMarkers(buckets.stable, value));
    setOpenPanels((current) => {
      const next = new Set([...current].filter((target) => !target.startsWith(`${id}-stable-`)));
      if (value.trim()) matchingPanels.forEach((panel) => next.add(panelId("stable", panel.name)));
      return next;
    });
  }

  return (
    <div className="min-w-0 space-y-4">
      <section className="space-y-2" aria-label="Clinical panel status">
        <h2 className="text-sm font-bold">Panel overview</h2>
        <div className="flex flex-wrap gap-2">
          {panels.map((panel) => {
            const flagged = buckets.needsAttention.filter((marker) => marker.clinicalPanel === panel.name).length;
            const degraded = buckets.degraded.filter((marker) => marker.clinicalPanel === panel.name).length;
            const unknown = panel.markers.filter((marker) => marker.status === "unknown").length;
            const status = flagged ? `${flagged} flagged` : degraded ? `${degraded} degraded` : unknown ? `${unknown} unknown` : "Normal";
            const color = flagged ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
              : degraded ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"
              : unknown ? "border-border bg-muted text-muted-foreground"
              : "border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-900 dark:bg-teal-950 dark:text-teal-200";
            return (
              <button key={panel.name} type="button" onClick={() => openClinicalPanel(panel.name)}
                className={`min-h-9 rounded-full border px-3 py-1.5 text-left text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${color}`}>
                {panel.shortName} · {status}
              </button>
            );
          })}
        </div>
      </section>

      {/* Layer 2: triage accordions contain collapsible clinical panels and compact rows. */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold">Biomarker priorities</h2>
          <span className="text-xs tabular-nums text-muted-foreground">{Object.values(buckets).flat().length} markers</span>
        </div>
        {triagePriorities.map((priority) => {
          const style = priorityStyles[priority];
          const markers = buckets[priority];
          const sectionId = `${id}-${priority}`;
          const filteredMarkers = priority === "stable" ? filterBiomarkerMarkers(markers, search) : markers;
          const groupedPanels = groupBiomarkersByClinicalPanel(filteredMarkers);
          const expanded = openSections[priority];
          return (
            <section key={priority} className="min-w-0 overflow-hidden rounded-xl border bg-card">
              <h3>
                <button type="button" aria-expanded={expanded} aria-controls={sectionId}
                  onClick={() => setOpenSections((current) => ({ ...current, [priority]: !current[priority] }))}
                  className={`flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${style.color}`}>
                  <span>{style.label} <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-foreground">{markers.length}</span></span>
                  <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
                </button>
              </h3>
              <div id={sectionId} hidden={!expanded}>
                {expanded && <div className="space-y-2 border-t p-2">
                  {priority === "stable" && markers.length > 0 && <label className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2 focus-within:ring-2 focus-within:ring-primary">
                    <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <input className="min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm" aria-label="Search stable and normal markers" placeholder="Search markers" value={search} onChange={(event) => updateStableSearch(event.target.value)} />
                  </label>}
                  {groupedPanels.map((panel) => {
                    const target = panelId(priority, panel.name);
                    const panelOpen = openPanels.has(target);
                    return (
                      <section key={panel.name} className="min-w-0 rounded-lg border">
                        <h4>
                          <button id={target} type="button" aria-expanded={panelOpen} aria-controls={`${target}-rows`}
                            onClick={() => togglePanel(target)}
                            className="flex min-h-11 w-full scroll-mt-24 items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-left text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary sm:text-sm">
                            <span>{panel.name} <span className="text-muted-foreground">({panel.markers.length})</span></span>
                            <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${panelOpen ? "rotate-180" : ""}`} />
                          </button>
                        </h4>
                        <div id={`${target}-rows`} hidden={!panelOpen}>
                          {panelOpen && <div className="divide-y border-t">{panel.markers.map((marker) => <CompactBiomarkerRow key={marker.name} marker={marker} />)}</div>}
                        </div>
                      </section>
                    );
                  })}
                  {!groupedPanels.length && <p className="px-2 py-2 text-xs text-muted-foreground">{markers.length ? "No matching markers." : style.empty}</p>}
                </div>}
              </div>
            </section>
          );
        })}
        <p className="px-1 text-xs leading-relaxed text-muted-foreground">Priority uses the latest reference limits and changes over 5% toward a boundary or the middle of the range.</p>
      </div>
    </div>
  );
}

function filterBiomarkerMarkers(markers: ClassifiedBiomarker[], query: string) {
  const search = query.trim().toLowerCase();
  return markers.filter((marker) => `${marker.name} ${marker.latest.originalName} ${marker.clinicalPanel}`.toLowerCase().includes(search));
}

function formatBiomarkerDelta(marker: ClassifiedBiomarker) {
  if (!marker.previousReportDate) return marker.readings.length === 1 ? "First report" : "No earlier report";
  const previousDate = formatShortReportDate(marker.previousReportDate, true);
  if (marker.delta === null) return `No comparison · ${previousDate}`;
  const signed = (value: number) => `${value > 0 ? "+" : ""}${Number(value.toFixed(2))}`;
  const arrow = marker.delta > 0 ? "↑ " : marker.delta < 0 ? "↓ " : "";
  const change = marker.deltaPercent !== null ? `${signed(marker.deltaPercent)}%` : `${signed(marker.delta)} ${marker.latest.unit ?? ""}`.trim();
  return `${arrow}${change} vs ${previousDate}`;
}

function CompactBiomarkerRow({ marker }: { marker: ClassifiedBiomarker }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const abnormal = marker.status === "high" || marker.status === "low" || marker.status === "critical";
  const statusClass = abnormal ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"
    : marker.status === "normal" ? "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200" : "bg-muted text-muted-foreground";
  return (
    <article className="min-w-0">
      <button type="button" aria-expanded={expanded} aria-controls={id}
        className="flex min-h-14 w-full min-w-0 items-center gap-2 px-2.5 py-2 text-left hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
        onClick={() => setExpanded((open) => !open)}>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="break-words text-sm font-semibold leading-tight">{marker.name}</p>
          <p className="text-xs text-muted-foreground"><span className="sr-only">Last test </span><time dateTime={marker.latestReportDate}>{formatShortReportDate(marker.latestReportDate)}</time></p>
        </div>
        <div className="min-w-0 flex-1 space-y-0.5 text-right">
          <div className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5">
            <span className="break-words text-sm font-bold tabular-nums">{formatReadingValue(marker.latest)}</span>
            <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold capitalize ${statusClass}`}>{marker.status === "unknown" ? "Unknown" : marker.status}</span>
          </div>
          <p className="break-words text-xs tabular-nums leading-tight text-muted-foreground">{formatBiomarkerDelta(marker)}</p>
        </div>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>
      {/* Layer 3: mount the chart and full dated reading history only when the row opens. */}
      <div id={id} hidden={!expanded}>
        {expanded && <div className="border-t p-2 sm:p-3"><BiomarkerTrendChart readings={marker.readings} /></div>}
      </div>
    </article>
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
