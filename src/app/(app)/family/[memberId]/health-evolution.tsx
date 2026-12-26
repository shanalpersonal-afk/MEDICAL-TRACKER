"use client";

import { useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  groupCoreHealthTrackers, groupDiagnosticScanEvolution,
  type BiomarkerPriority, type ClassifiedBiomarker, type DiagnosticRecord, type SavedBiomarkerReading,
} from "@/lib/lab/trends";

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const colors = ["#0d9488", "#7c3aed", "#d97706", "#2563eb"];

function formatReading(reading: SavedBiomarkerReading) {
  const value = reading.value ?? reading.valueText ?? "—";
  const unit = reading.unit?.trim() || "";
  return `${value}${unit && unit !== "%" ? " " : ""}${unit}`;
}

function TrackerReading({ marker }: { marker: ClassifiedBiomarker }) {
  const { name, latest, previous, status, delta } = marker;
  const flagged = status !== "normal" && status !== "unknown";
  return (
    <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border py-2 text-sm">
      <span className="font-medium">{name}</span>
      <span className="font-semibold tabular-nums">
        {delta !== null && previous && <span className="font-normal text-muted-foreground">{formatReading(previous)} → </span>}
        {formatReading(latest)}
      </span>
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${flagged
        ? "bg-amber-100 text-amber-900" : status === "normal" ? "bg-teal-100 text-teal-900" : "bg-muted text-muted-foreground"}`}>
        {flagged ? "Flagged" : status === "normal" ? "Normal" : "Unknown"}
      </span>
    </span>
  );
}

// Keep each unit on its own scale, including older results recorded in a different unit.
function buildTrackerSeries(markers: ClassifiedBiomarker[]) {
  const series = new Map<string, { key: string; name: string; unit: string; color: string; values: Map<number, number> }>();
  markers.forEach((marker, index) => {
    for (const reading of marker.readings) {
      if (reading.value === null || !Number.isFinite(reading.value)) continue;
      const unit = reading.unit?.trim() || "Unit unknown";
      const key = `${marker.name} (${unit})`;
      const date = Date.parse(reading.reportDate.slice(0, 10));
      if (!Number.isFinite(date)) continue;
      const line = series.get(key) ?? { key: `series${series.size}`, name: key, unit, color: colors[index], values: new Map() };
      line.values.set(date, reading.value);
      series.set(key, line);
    }
  });
  return [...series.values()];
}

function TrackerChart({ series }: { series: ReturnType<typeof buildTrackerSeries> }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const units = [...new Set(series.map((line) => line.unit))];
  const visible = series.filter((line) => !hidden.includes(line.name));
  const dates = [...new Set(visible.flatMap((line) => [...line.values.keys()]))].sort((a, b) => a - b);
  const points = dates.map((date) => ({
    date,
    ...Object.fromEntries(visible.map((line) => [line.key, line.values.get(date)])),
  }));
  const dateDomain: [number | string, number | string] = dates.length === 1
    ? [dates[0] - 86400000, dates[0] + 86400000]
    : ["dataMin", "dataMax"];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {series.map((line) => {
          const active = !hidden.includes(line.name);
          return (
            <button key={line.name} type="button" aria-pressed={active}
              className={`flex min-h-9 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium ${active ? "bg-card" : "text-muted-foreground line-through"}`}
              onClick={() => setHidden(active ? [...hidden, line.name] : hidden.filter((name) => name !== line.name))}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: line.color }} />
              {line.name}
            </button>
          );
        })}
      </div>
      {units.length === 2 && <div className="flex justify-between text-xs text-muted-foreground">
        <span>Left · {units[0]}</span><span>Right · {units[1]}</span>
      </div>}
      {visible.length === 0 ? <p className="text-sm text-muted-foreground">Select a marker to plot its readings.</p> : (
        <div className="h-60 min-w-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart data={points} margin={{ top: 12, left: 0, right: 8, bottom: 4 }}>
              <CartesianGrid vertical={false} strokeOpacity={0.15} stroke="currentColor" />
              <XAxis dataKey="date" type="number" scale="time" domain={dateDomain}
                tickFormatter={(date) => monthFormat.format(date)} tick={{ fontSize: 11 }} minTickGap={24} />
              {units.map((unit, index) => (
                <YAxis key={unit} yAxisId={unit} orientation={index === 0 ? "left" : "right"}
                  width={44} tick={{ fontSize: 11 }} domain={["auto", "auto"]} />
              ))}
              <Tooltip labelFormatter={(date) => dateFormat.format(Number(date))} />
              {visible.map((line) => (
                <Line key={line.name} dataKey={line.key} yAxisId={line.unit} name={line.name}
                  type="linear" stroke={line.color} strokeWidth={2.5} dot={{ r: 3 }} connectNulls isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

function CoreTrackerCard({ tracker }: { tracker: ReturnType<typeof groupCoreHealthTrackers>[number] }) {
  const [expanded, setExpanded] = useState(false);
  const series = expanded ? buildTrackerSeries(tracker.markers) : [];
  const units = [...new Set(series.map((line) => line.unit))];
  return (
    <article className={`min-w-0 rounded-2xl border border-border bg-card p-3 ${expanded ? "sm:col-span-2" : ""}`}>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="block w-full text-left">
        <span className="mb-2 flex items-center justify-between gap-2 font-bold">
          {tracker.title}
          <ChevronDown aria-hidden className={`h-4 w-4 text-muted-foreground ${expanded ? "rotate-180" : ""}`} />
        </span>
        {tracker.markers.map((marker) => <TrackerReading key={marker.name} marker={marker} />)}
      </button>
      {expanded && <div className="mt-3 space-y-4">
        {series.length === 0 && <p className="text-sm text-muted-foreground">No numeric results to plot.</p>}
        {units.map((unit, index) => index % 2 === 0 && (
          <TrackerChart key={unit} series={series.filter((line) => units.slice(index, index + 2).includes(line.unit))} />
        ))}
      </div>}
    </article>
  );
}

function ScanEvolution({ memberId, records }: { memberId: string; records: readonly DiagnosticRecord[] }) {
  const scans = groupDiagnosticScanEvolution(records);
  if (!scans.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-base font-bold">Scan &amp; Diagnostic Evolution</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {scans.map(({ modality, reports }) => (
          <article key={modality} className="min-w-0 rounded-2xl border border-border bg-card p-3">
            <h3 className="mb-2 font-semibold">{modality}</h3>
            <ol className="space-y-3 border-l-2 border-teal-600/30 pl-3">
              {reports.map((report) => (
                <li key={report.id} className="relative text-sm">
                  <div className="absolute -left-[17px] top-2 h-2 w-2 rounded-full bg-teal-600" />
                  <div className="flex items-center justify-between gap-2">
                    <time dateTime={report.date} className="text-xs font-semibold text-muted-foreground">
                      {dateFormat.format(Date.parse(report.date))}
                    </time>
                    {report.hasFile && <a target="_blank" rel="noopener noreferrer"
                      href={`/api/members/${encodeURIComponent(memberId)}/records/${encodeURIComponent(report.id)}?original=1`}
                      aria-label={`View File for ${modality} on ${report.date}`}
                      className="inline-flex min-h-8 items-center gap-1 text-xs font-semibold text-primary">
                      View File <ExternalLink className="h-3 w-3" />
                    </a>}
                  </div>
                  <p className="break-words">{report.impression}</p>
                </li>
              ))}
            </ol>
          </article>
        ))}
      </div>
    </section>
  );
}

export function HealthEvolution({ memberId, buckets, records }: {
  memberId: string;
  buckets: Record<BiomarkerPriority, ClassifiedBiomarker[]>;
  records: readonly DiagnosticRecord[];
}) {
  const trackers = groupCoreHealthTrackers(buckets);
  return (
    <>
      {trackers.length > 0 && <section className="space-y-3">
        <h2 className="text-base font-bold">Core Health Trackers</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {trackers.map((tracker) => <CoreTrackerCard key={tracker.title} tracker={tracker} />)}
        </div>
      </section>}
      <ScanEvolution memberId={memberId} records={records} />
    </>
  );
}
