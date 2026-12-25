"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, Search } from "lucide-react";
import { toast } from "sonner";
import { RecordCard } from "@/components/records/record-card";
import { readClinicalList, readStructuredData, recordDate, timelineCategory } from "@/app/api/members/[id]/records/timeline";
import type { MemberHealthRecord } from "../use-member-access";
import { MemberRecordCard, type TimelineRecord } from "./member-record-card";

type TimelineProps = {
  memberId: string;
  records: TimelineRecord[];
  canWrite: boolean;
  active: boolean;
  reload: () => void;
  owned?: boolean;
  localIds?: Set<string>;
  unsynced?: MemberHealthRecord[];
};

type AdvisedTest = { visit: TimelineRecord; name: string; completed: boolean };
const visitDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

function TestsAdvisedChecklist({ records, canWrite, memberId }: TimelineProps) {
  const [saving, setSaving] = useState<string | null>(null);
  const [savedTests, setSavedTests] = useState<Record<string, string[]>>({});
  const tests = records.flatMap((visit) => {
    if (timelineCategory(visit) !== "Visits & Rx") return [];
    const data = readStructuredData(visit.structuredData);
    const completed = savedTests[visit.id] ?? readClinicalList(data.completedTests);
    return readClinicalList(data.testsAdvised).map((name) => ({ visit, name, completed: completed.includes(name) }));
  });
  const pending = tests.filter((test) => !test.completed);
  const completed = tests.filter((test) => test.completed);
  if (!tests.length) return null;

  // Persist the requested state and move the test only after the server confirms it.
  async function saveTestCompletion({ visit, name, completed }: AdvisedTest) {
    if (!canWrite || saving) return;
    setSaving(visit.id);
    try {
      const response = await fetch(`/api/members/${encodeURIComponent(memberId)}/records/${encodeURIComponent(visit.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ test: name, completed: !completed }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setSavedTests((previous) => ({ ...previous, [visit.id]: result.completedTests }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save this test.");
    } finally {
      setSaving(null);
    }
  }

  function renderTest(test: AdvisedTest) {
    const { visit, name, completed } = test;
    const doctor = visit.doctorName || visit.doctor_name;
    return (
      <li key={JSON.stringify([visit.id, name])} className="flex flex-wrap items-center gap-2 border-t py-2.5">
        <label className="flex min-w-0 flex-1 items-start gap-2 text-sm">
          <input type="checkbox" checked={completed} disabled={!canWrite || !!saving}
            onChange={() => void saveTestCompletion(test)} className="mt-1 size-4 shrink-0 accent-teal-700" />
          <span className="min-w-0 break-words">
            <span className={completed ? "line-through" : "font-medium"}>{name}</span>
            <span className="block text-xs text-muted-foreground">
              {[visitDate.format(new Date(recordDate(visit))), visit.specialty, doctor].filter(Boolean).join(" · ")}
            </span>
          </span>
        </label>
        {canWrite && !completed && <Link href={`/lab-insights?memberId=${encodeURIComponent(memberId)}`}
          className="text-xs font-semibold text-primary">+ Upload Result</Link>}
      </li>
    );
  }

  return (
    <details open className="rounded-2xl border bg-card px-4">
      <summary className="flex cursor-pointer items-center justify-between py-3 text-sm font-bold">
        Pending Tests Advised ({pending.length}) <ChevronDown className="size-4" />
      </summary>
      <ul>{pending.map(renderTest)}</ul>
      {completed.length > 0 && <details className="border-t py-3">
        <summary className="cursor-pointer text-sm font-medium text-muted-foreground">Completed ({completed.length})</summary>
        <ul className="mt-2">{completed.map(renderTest)}</ul>
      </details>}
    </details>
  );
}

function FilterPills({ label, options, selected, select }: {
  label: string;
  options: string[];
  selected: string;
  select: (value: string) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1.5 overflow-x-auto pb-1">
      {label !== "Type" && <span className="text-xs font-medium text-muted-foreground">{label}</span>}
      {options.map((value) => (
        <button key={value} type="button" aria-pressed={value === selected}
          onClick={() => select(value === selected ? "" : value)}
          className="shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground">
          {value}
        </button>
      ))}
    </div>
  );
}

// Group consecutive pages by clinical month so a month spanning two pages gets one header.
function groupRecordsByMonth(records: TimelineRecord[]) {
  const months = new Map<string, TimelineRecord[]>();
  for (const record of records) {
    const month = monthYear.format(new Date(recordDate(record)));
    const entries = months.get(month) ?? [];
    entries.push(record);
    months.set(month, entries);
  }
  return Array.from(months);
}

export function MemberTimeline(props: TimelineProps) {
  const { memberId, records, active, canWrite, reload, owned, localIds, unsynced = [] } = props;
  const [opened, setOpened] = useState(active);
  useEffect(() => {
    if (active) setOpened(true);
  }, [active]);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [page, setPage] = useState<TimelineRecord[]>([]);
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const specialties = [...new Set(records.flatMap((record) => record.specialty?.trim() || []))];
  const diagnoses = [...new Set(records.flatMap((record) => record.diagnosis?.trim() || []))];
  const query = new URLSearchParams({ search, type: type || "All", specialty, diagnosis }).toString();

  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/members/${encodeURIComponent(memberId)}/records?${query}&offset=${offset}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(result.error);
        setPage((previous) => offset
          ? [...previous, ...result.records.filter((record: TimelineRecord) => !previous.some((item) => item.id === record.id))]
          : result.records);
        setNextOffset(result.nextOffset);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Couldn't load records.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, search && !offset ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [opened, memberId, query, offset, retry, search]);

  function resetPage() {
    setOffset(0);
    setNextOffset(null);
    setPage([]);
    setLoading(true);
  }

  function refreshTimeline() {
    resetPage();
    setRetry((value) => value + 1);
    reload();
  }

  const localMatches = unsynced.filter((record) => {
    if (type && timelineCategory(record) !== type) return false;
    if (specialty && record.specialty?.trim() !== specialty) return false;
    if (diagnosis && record.diagnosis?.trim() !== diagnosis) return false;
    const data = readStructuredData(record.structuredData);
    return [record.title, record.doctor_name, record.hospital_name, record.diagnosis, record.specialty, record.notes,
      data.testsAdvised, data.keyFindings, data.impression].some((value) => String(value ?? "").toLowerCase().includes(search.trim().toLowerCase()));
  });
  const lastRecord = page.at(-1);
  const visible = [...page, ...localMatches.filter((record) =>
    !page.some((saved) => saved.id === record.id) &&
    (!nextOffset || !lastRecord || recordDate(record) >= recordDate(lastRecord)))]
    .sort((a, b) => recordDate(b).localeCompare(recordDate(a)) || b.created_at.localeCompare(a.created_at));

  return (
    <div className="space-y-4">
      {opened && <TestsAdvisedChecklist {...props} />}
      <h2 className="text-base font-bold">Records &amp; Timeline ({records.length})</h2>
      <div className="space-y-2">
        <div className="relative">
          <Search className="absolute left-3 top-3.5 size-4 text-muted-foreground" />
          <input aria-label="Search records" placeholder="Search records, tests or medicines" maxLength={200}
            value={search} onChange={(event) => { resetPage(); setSearch(event.target.value); }}
            className="h-11 w-full rounded-xl border bg-background pl-10 pr-3 text-sm" />
        </div>
        <FilterPills label="Type" options={["All", "Visits & Rx", "Labs", "Scans"]} selected={type || "All"}
          select={(value) => { resetPage(); setType(value === "All" ? "" : value); }} />
        {specialties.length > 0 && <FilterPills label="Specialty" options={specialties} selected={specialty}
          select={(value) => { resetPage(); setSpecialty(value); }} />}
        {diagnoses.length > 0 && <FilterPills label="Diagnosis" options={diagnoses} selected={diagnosis}
          select={(value) => { resetPage(); setDiagnosis(value); }} />}
      </div>
      <div className="ml-2 space-y-6 border-l border-border pl-5">
        {groupRecordsByMonth(visible).map(([month, entries]) => (
          <section key={month} className="space-y-3">
            <h3 className="relative font-bold before:absolute before:-left-[25px] before:top-2 before:size-2 before:rounded-full before:bg-primary">{month}</h3>
            {entries.map((record) => page.includes(record)
              ? <MemberRecordCard key={record.id} record={record} canWrite={canWrite} reload={refreshTimeline}
                  owned={owned} hasLocalRecord={localIds?.has(record.id)} />
              : <RecordCard key={record.id} record={record} />)}
          </section>
        ))}
      </div>
      {loading && <p role="status" className="text-center text-sm text-muted-foreground">Loading records…</p>}
      {error && <p role="alert" className="text-center text-sm">{error} <button className="underline" onClick={() => setRetry(retry + 1)}>Retry</button></p>}
      {!loading && !error && !visible.length && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
        {records.length ? "No matching records." : "No saved records yet."}
      </p>}
      {!loading && !error && nextOffset !== null && <button type="button" onClick={() => setOffset(nextOffset)}
        className="w-full rounded-xl border py-3 text-sm font-semibold text-primary">Load Older Records</button>}
    </div>
  );
}
