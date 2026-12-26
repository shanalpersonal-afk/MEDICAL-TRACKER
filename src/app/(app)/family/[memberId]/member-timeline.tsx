"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Search } from "lucide-react";
import { toast } from "sonner";
import { RecordCard } from "@/components/records/record-card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AdvisedTestBadge, type ReportNavigation } from "./advised-test-badge";
import {
  isLinkableReport, readClinicalList, readStructuredData, readTestChecklist,
  recordDate, reportMatchScore, timelineCategory, type LinkedTest,
} from "@/app/api/members/[id]/records/timeline";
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

type AdvisedTest = { visit: TimelineRecord; name: string; completed: boolean; link?: LinkedTest };
const visitDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

// Rank likely matches first, then show the most recent reports within each group.
function ExistingReportPicker({ test, reports, saving, select, close }: {
  test: AdvisedTest;
  reports: Map<string, TimelineRecord>;
  saving: boolean;
  select: (recordId: string) => void;
  close: () => void;
}) {
  const ranked = [...reports.values()].map((report) => ({
    report, score: reportMatchScore(test.name, report),
  })).sort((a, b) => b.score - a.score || recordDate(b.report).localeCompare(recordDate(a.report)));
  return <Dialog open onOpenChange={(open) => { if (!open && !saving) close(); }}>
    <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-md">
      <DialogHeader><DialogTitle>Link a report to {test.name}</DialogTitle></DialogHeader>
      {!ranked.length && <p className="text-sm text-muted-foreground">No uploaded reports for this member yet.</p>}
      <ul className="divide-y">
        {ranked.map(({ report, score }) => <li key={report.id}>
          <button type="button" disabled={saving} onClick={() => select(report.id)}
            className="w-full rounded-lg px-2 py-3 text-left text-sm hover:bg-muted disabled:opacity-60">
            <span className="block break-words font-medium">{report.title}</span>
            <span className="text-xs text-muted-foreground">
              {visitDate.format(new Date(recordDate(report)))}{score > 0 && " · Likely match"}
            </span>
          </button>
        </li>)}
      </ul>
    </DialogContent>
  </Dialog>;
}

function TestsAdvisedChecklist({ records, canWrite, memberId, navigation, reload }: TimelineProps & {
  navigation: ReportNavigation;
}) {
  const [saving, setSaving] = useState<string | null>(null);
  const [picker, setPicker] = useState<AdvisedTest | null>(null);
  const [savedTests, setSavedTests] = useState<Record<string, {
    previousData: unknown;
    checklist: ReturnType<typeof readTestChecklist>;
  }>>({});
  const tests = records.flatMap((visit) => {
    if (timelineCategory(visit) !== "Visits & Rx") return [];
    const data = readStructuredData(visit.structuredData);
    const saved = savedTests[visit.id];
    const { completedTests, linkedTests } = saved && saved.previousData === visit.structuredData
      ? saved.checklist : readTestChecklist(data);
    return readClinicalList(data.testsAdvised).map((name) => ({
      visit, name, completed: completedTests.includes(name), link: linkedTests[name],
    }));
  });
  const pending = tests.filter((test) => !test.completed);
  const completed = tests.filter((test) => test.completed);
  if (!tests.length) return null;

  // Persist the requested state and move the test only after the server confirms it.
  async function saveTestCompletion({ visit, name, completed }: AdvisedTest, linkedRecordId?: string) {
    if (!canWrite || saving) return;
    setSaving(visit.id);
    try {
      const response = await fetch(`/api/members/${encodeURIComponent(memberId)}/records/${encodeURIComponent(visit.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ test: name, completed: !completed, linkedRecordId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setSavedTests((previous) => ({
        ...previous, [visit.id]: { previousData: visit.structuredData, checklist: readTestChecklist(result) },
      }));
      setPicker(null);
      reload();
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
        <div className="flex min-w-0 flex-1 items-start gap-2 text-sm">
          <input type="checkbox" checked={completed} disabled={!canWrite || !!saving}
            aria-label={name} onChange={() => void saveTestCompletion(test)} className="mt-1 size-4 shrink-0 accent-teal-700" />
          <div className="min-w-0 break-words">
            {completed ? <AdvisedTestBadge name={name} completed link={test.link} navigation={navigation} /> : <span className="font-medium">{name}</span>}
            <span className="mt-1 block text-xs text-muted-foreground">
              {[visitDate.format(new Date(recordDate(visit))), visit.specialty, doctor].filter(Boolean).join(" · ")}
            </span>
          </div>
        </div>
        {canWrite && !completed && <div className="flex flex-wrap gap-3 text-xs font-semibold text-primary">
          <button type="button" disabled={!!saving} onClick={() => setPicker(test)}>Link Existing</button>
          <Link href={`/lab-insights?${new URLSearchParams({ memberId, fulfillTest: name, sourceRecordId: visit.id })}`}>+ Upload Result</Link>
        </div>}
      </li>
    );
  }

  return (
    <details open className="rounded-2xl border bg-card px-4">
      <summary className="flex cursor-pointer items-center justify-between py-3 text-sm font-bold">
        Pending Tests Advised ({pending.length}) <ChevronDown className="size-4" />
      </summary>
      <ul>{pending.map(renderTest)}</ul>
      {canWrite && picker && <ExistingReportPicker test={picker} reports={navigation.reports} saving={!!saving}
        select={(id) => void saveTestCompletion(picker, id)} close={() => setPicker(null)} />}
      {completed.length > 0 && <details className="border-t py-3">
        <summary className="cursor-pointer text-sm font-medium text-muted-foreground">Completed ({completed.length})</summary>
        <ul className="mt-2">{completed.map(renderTest)}</ul>
      </details>}
    </details>
  );
}

const conditionNames = [
  { name: "Fatty Liver", pattern: /\b(?:fatty liver|hepatic steatosis|fatty infiltration of the liver)\b/i },
  { name: "Kidney Stones", pattern: /\b(?:nephrolithiasis|(?:renal|kidney) (?:stones?|calculi|calculus))\b/i },
  { name: "UTI", pattern: /\b(?:urinary tract infection|uti)\b/i },
];
const labValue = /:|\b(?:mg|g|ng|pg|mmol|µmol|umol|meq|iu|u|cells)\s*\/\s*(?:d?l|ml|µl|ul|mm3)\b|\bfl\s*\(|\d\s*%|\b(?:high|low|critical)\s*\)/i;
const excludedFinding = /\b(?:normal|no significant|within predicted|within limits|unremarkable|baseline wander|raw ecg tracing|no evidence|negative for|absent|ruled out)\b|^\s*(?:no|without)\b/i;

// Use the same condition name across grades and synonyms, counting each record only once.
function extractCleanDiagnosisTags(record: Pick<MemberHealthRecord, "diagnosis" | "structuredData">) {
  const data = readStructuredData(record.structuredData);
  const tags = new Set<string>();
  for (const text of [record.diagnosis, data.diagnosis, data.impression]) {
    if (typeof text !== "string") continue;
    const finding = text.trim().replace(/^(?:diagnosis|impression|conclusion)\s*:\s*/i, "");
    if (!finding || labValue.test(finding)) continue;

    for (const clause of finding.split(/[;\n,]|\.(?=\s|$)/)) {
      if (excludedFinding.test(clause)) continue;
      const matches = conditionNames.filter(({ pattern }) => pattern.test(clause));
      if (matches.length) {
        for (const { name } of matches) tags.add(name);
        continue;
      }

      const words = clause.trim()
        .replace(/^(?:(?:suggestive of|consistent with|features of|evidence of|possible|probable|mild|moderate|severe)\s+)+/i, "")
        .replace(/^grade\s+[\divx/]+[\s-]+/i, "")
        .split(/\s+/);
      const label: string[] = [];
      for (const word of words) {
        if (label.length === 4 || [...label, word].join(" ").length > 26 || !/^[\p{L}][\p{L}-]*$/u.test(word)) break;
        if (/^(?:with|and|of|in|is|are|was|noted|seen|detected|present|measuring)$/i.test(word)) break;
        label.push(word.length <= 5 && word.toUpperCase() === word ? word : word[0].toUpperCase() + word.slice(1).toLowerCase());
      }
      if (label.length) tags.add(label.join(" "));
    }
  }
  return [...tags];
}

const shortMonth = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });

// Show one month for same-month visits and a range when the condition spans months.
function formatDiagnosisMarker(count: number, first: string, last: string) {
  const month = (date: string) => shortMonth.format(new Date(date)) + " '" + date.slice(2, 4);
  if (first !== last) return "(" + count + " • " + month(first) + "–" + month(last) + ")";
  return (count > 1 ? "(" + count + ") " : "") + "• " + month(first);
}

function buildDiagnosisFilters(records: TimelineRecord[], unsynced: MemberHealthRecord[]) {
  const filters = new Map<string, { ids: Set<string>; first: string; last: string }>();
  const savedIds = new Set(records.map((record) => record.id));
  for (const record of [...records, ...unsynced.filter((item) => !savedIds.has(item.id))]) {
    const month = recordDate(record).slice(0, 7);
    for (const tag of extractCleanDiagnosisTags(record)) {
      const filter = filters.get(tag) ?? { ids: new Set<string>(), first: month, last: month };
      filter.ids.add(record.id);
      if (month < filter.first) filter.first = month;
      if (month > filter.last) filter.last = month;
      filters.set(tag, filter);
    }
  }
  return filters;
}

function FilterPills({ label, options, selected, select, marker }: {
  label: string;
  options: string[];
  selected: string;
  select: (value: string) => void;
  marker?: (value: string) => string;
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1.5 overflow-x-auto pb-1">
      {label !== "Type" && <span className="text-xs font-medium text-muted-foreground">{label}</span>}
      {options.map((value) => (
        <button key={value} type="button" aria-pressed={value === selected}
          onClick={() => select(value === selected ? "" : value)}
          className="shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground">
          {value} {marker?.(value)}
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
  const { memberId, records, active, canWrite, reload, owned, localIds, unsynced } = props;
  const [opened, setOpened] = useState(active);
  useEffect(() => {
    if (active) setOpened(true);
  }, [active]);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [focusedReportId, setFocusedReportId] = useState("");
  // Track month headers the user has opened while the current filter is active.
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(() => new Set());
  const [collapsedMonths, setCollapsedMonths] = useState<Set<string>>(() => new Set());
  const hasActiveFilter = !!(search.trim() || type || specialty || diagnosis);
  const [page, setPage] = useState<TimelineRecord[]>([]);
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const specialties = [...new Set(records.flatMap((record) => record.specialty?.trim() || []))];
  const diagnoses = useMemo(() => buildDiagnosisFilters(records, unsynced ?? []), [records, unsynced]);
  const selectedDiagnosis = diagnoses.get(diagnosis);
  const query = new URLSearchParams(focusedReportId
    ? { recordId: focusedReportId }
    : { search, type: type || "All", specialty }).toString();
  const reports = useMemo(() => {
    const localOnly = new Set(unsynced?.map((record) => record.id));
    return new Map(records.filter((record) => !localOnly.has(record.id) && isLinkableReport(record))
      .map((record) => [record.id, record]));
  }, [records, unsynced]);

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
  }, [opened, memberId, query, offset, retry, search, diagnosis]);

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

  // A report without a file can be outside the current filters or on an older page.
  function showReport(recordId: string) {
    resetPage();
    setFocusedReportId(recordId);
    setRetry((value) => value + 1);
  }

  useEffect(() => {
    if (!focusedReportId || loading || !active) return;
    document.getElementById(`record-${focusedReportId}`)?.scrollIntoView({ block: "center" });
  }, [focusedReportId, loading, active]);

  const navigation = { reports, showReport };
  const localMatches = (unsynced ?? []).filter((record) => {
    if (type && timelineCategory(record) !== type) return false;
    if (specialty && record.specialty?.trim() !== specialty) return false;
    const data = readStructuredData(record.structuredData);
    return [record.title, record.doctor_name, record.hospital_name, record.diagnosis, record.specialty, record.notes,
      data.testsAdvised, data.keyFindings, data.impression].some((value) => String(value ?? "").toLowerCase().includes(search.trim().toLowerCase()));
  });
  const lastRecord = page.at(-1);
  const visible = focusedReportId ? page : [...page, ...localMatches.filter((record) =>
    !page.some((saved) => saved.id === record.id) &&
    (!nextOffset || !lastRecord || recordDate(record) >= recordDate(lastRecord)))]
    .filter((record) => !selectedDiagnosis || selectedDiagnosis.ids.has(record.id))
    .sort((a, b) => recordDate(b).localeCompare(recordDate(a)) || b.created_at.localeCompare(a.created_at));

  // A matching condition may appear only on older pages of the server-filtered history.
  const hasOlderRecords = nextOffset !== null && (!selectedDiagnosis || visible.length < selectedDiagnosis.ids.size);
  const needsOlderPage = !!selectedDiagnosis && !visible.length && hasOlderRecords;
  useEffect(() => {
    if (needsOlderPage && !loading && !error) setOffset(nextOffset);
  }, [needsOlderPage, loading, error, nextOffset]);

  return (
    <div className="space-y-4">
      {opened && <TestsAdvisedChecklist {...props} navigation={navigation} reload={refreshTimeline} />}
      <h2 className="text-base font-bold">Records &amp; Timeline ({records.length})</h2>
      {focusedReportId ? <button type="button" className="text-sm font-semibold text-primary"
        onClick={() => { resetPage(); setFocusedReportId(""); }}>Back to Timeline</button> : <div className="space-y-2">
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
        {diagnoses.size > 0 && <FilterPills label="Diagnosis" options={[...diagnoses.keys()]} selected={diagnosis}
          marker={(tag) => {
            const { ids, first, last } = diagnoses.get(tag)!;
            return formatDiagnosisMarker(ids.size, first, last);
          }}
          select={(value) => { resetPage(); setDiagnosis(value); }} />}
      </div>}
      <div className="ml-2 space-y-6 border-l border-border pl-5">
        {groupRecordsByMonth(visible).map(([month, entries], index) => {
          // Newest month opens by default. Filtered results always open their month.
          const expanded = hasActiveFilter || expandedMonths.has(month) ||
            (!collapsedMonths.has(month) && index === 0);
          const toggleMonth = () => {
            setExpandedMonths(current => {
              const next = new Set(current);
              if (expanded) next.delete(month);
              else next.add(month);
              return next;
            });
            setCollapsedMonths(current => {
              const next = new Set(current);
              if (expanded) next.add(month);
              else next.delete(month);
              return next;
            });
          };
          return (
            <section key={month} className="space-y-3">
              <button type="button" aria-expanded={expanded} onClick={toggleMonth}
                className="relative flex min-h-11 w-full items-center gap-2 text-left font-bold before:absolute before:-left-[25px] before:top-4 before:size-2 before:rounded-full before:bg-primary">
                <ChevronDown className={`size-4 shrink-0 transition-transform ${expanded ? "" : "-rotate-90"}`} />
                <span>{month}</span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{entries.length}</span>
              </button>
              {expanded && entries.map((record) => page.includes(record)
                ? <MemberRecordCard key={record.id} record={record} canWrite={canWrite} reload={refreshTimeline}
                    navigation={navigation} highlighted={record.id === focusedReportId}
                    owned={owned} hasLocalRecord={localIds?.has(record.id)} />
                : <RecordCard key={record.id} record={record} />)}
            </section>
          );
        })}
      </div>
      {loading && <p role="status" className="text-center text-sm text-muted-foreground">Loading records…</p>}
      {error && <p role="alert" className="text-center text-sm">{error} <button className="underline" onClick={() => setRetry(retry + 1)}>Retry</button></p>}
      {!loading && !error && !needsOlderPage && !visible.length && <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
        {focusedReportId ? "This report is no longer available." : records.length ? "No matching records." : "No saved records yet."}
      </p>}
      {!loading && !error && !needsOlderPage && hasOlderRecords && <button type="button" onClick={() => setOffset(nextOffset)}
        className="w-full rounded-xl border py-3 text-sm font-semibold text-primary">Load Older Records</button>}
    </div>
  );
}
