"use client";

import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Loader2, Sparkles, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { handleQuotaError } from "@/lib/ai/quota-client";
import { isReadingOutsideReferenceRange, type MemberTrendData, type SavedBiomarkerReading } from "@/lib/lab/trends";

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

function MemberTrendHistory({ memberId }: { memberId: string }) {
  const [data, setData] = useState<MemberTrendData | null>(null);
  const [error, setError] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [selectedMarker, setSelectedMarker] = useState("");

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

  const markerOptions = Object.entries(data.groups).sort(([nameA, readingsA], [nameB, readingsB]) => {
    const priority = (readings: SavedBiomarkerReading[]) => Number(isReadingOutsideReferenceRange(readings[readings.length - 1])) * 2 + Number(readings.length >= 2);
    return priority(readingsB) - priority(readingsA) || nameA.localeCompare(nameB);
  });
  const marker = markerOptions.find(([name]) => name === selectedMarker) ?? markerOptions[0];
  const insight = data.insight;

  return (
    <div className="space-y-4">
      {marker ? (
        <>
          <label className="block space-y-1 text-sm font-medium">
            Biomarker
            <select className={selectClassName} value={marker[0]} onChange={(event) => setSelectedMarker(event.target.value)}>
              {markerOptions.map(([name, readings]) => (
                <option key={name} value={name}>
                  {name} · {readings.length} {readings.length === 1 ? "reading" : "readings"}{isReadingOutsideReferenceRange(readings[readings.length - 1]) ? " · Latest outside range" : ""}
                </option>
              ))}
            </select>
          </label>
          <BiomarkerTrendChart key={marker[0]} readings={marker[1]} />
        </>
      ) : (
        <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No saved biomarkers yet. Upload and save a lab report for this member to start tracking results.</div>
      )}

      <div className="space-y-3 border-t pt-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-primary" /> AI Trend &amp; Correlation Summary</h3>
        {!insight && <p className="text-sm text-muted-foreground">Analyze saved results to identify changes, possible patterns across biomarkers, and questions for your doctor.</p>}
        {insight && (
          <>
            <p className="text-xs text-muted-foreground">Last analyzed {new Date(insight.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {insight.readingCount} readings</p>
            {insight.isStale && <p className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">Saved readings have changed since this analysis. Refresh to include the latest results.</p>}
            {([
              ["Improved", insight.summary.improved],
              ["Worsened", insight.summary.worsened],
              ["Stable", insight.summary.stable],
              ["Possible correlations", insight.summary.correlations],
              ["Questions for your doctor", insight.summary.doctorQuestions],
            ] as const).map(([title, items]) => (
              <div key={title} className="space-y-1 rounded-lg border p-3">
                <h4 className="text-sm font-semibold">{title}</h4>
                {items.length ? <ul className="list-disc space-y-1 pl-4 text-sm">{items.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="text-sm text-muted-foreground">No supported findings.</p>}
              </div>
            ))}
            <p className="text-xs text-muted-foreground">{insight.summary.limitations}</p>
          </>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error} <button className="underline" onClick={reloadMemberTrends}>Reload trends</button></p>}
        <Button className="w-full" disabled={!data.readingCount || isAnalyzing} onClick={analyzeMemberTrends}>
          {isAnalyzing ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Analyzing trends...</> : insight ? "Refresh AI Analysis" : "Analyze Trends & Correlations"}
        </Button>
        <p className="text-xs text-muted-foreground">AI-generated insights are for informational purposes only and do not replace medical advice or diagnosis. Discuss results with a qualified doctor.</p>
      </div>
    </div>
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
            <MemberTrendHistory key={memberId} memberId={memberId} />
          </>
        ) : <p className="text-sm text-muted-foreground">Add a family member to track their biomarkers.</p>}
      </CardContent>
    </Card>
  );
}
