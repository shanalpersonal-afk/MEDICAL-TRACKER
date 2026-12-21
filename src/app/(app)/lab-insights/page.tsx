"use client";

import { Suspense, useState, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db/dexie";
import {
  Upload,
  FileText,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ArrowDown,
  ArrowUp,
  Minus,
  ShieldAlert,
  Info,
  Save,
  Check,
  Sparkles,
  ArrowLeftRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AppHeader } from "@/components/layout/app-header";
import { useLocale } from "@/lib/i18n/use-locale";
import { useMembers } from "@/hooks/use-members";
import { useRecords } from "@/hooks/use-records";
import { useHealthMetrics } from "@/hooks/use-health-metrics";
import { handleQuotaError } from "@/lib/ai/quota-client";
import { normalizeBiomarkerName, parseBiomarkerValue, splitBiomarkerResult } from "@/lib/lab/normalize";
import {
  buildReviewedLabRecord,
  createReviewedBiomarker,
  getReviewReportDate,
  reviewedLabReportSchema,
  type ReviewedBiomarker,
} from "@/lib/lab/review";
import { toast } from "sonner";
import { TrendsAndAIInsights } from "./trends-and-ai-insights";
import { useAccessibleMembers } from "../family/use-member-access";
import type { AccessibleMember } from "../family/use-member-access";
import type { MemberHealthRecord } from "../family/use-member-access";
import type { UploadedMedicalFile } from "@/app/api/uploadthing/medical-file";
import { compressDataUrl, uploadOriginalMedicalFile, validateMedicalFile } from "./upload-original-file";
import { DiagnosticReportUpload } from "./diagnostic-report-upload";

/**
 * Extract vitals (BP, sugar, temperature, SpO2) from lab markers
 * and auto-save them to healthMetrics so the Vitals page shows them.
 */
async function autoSaveVitalsFromMarkers(
  markers: Pick<LabMarker, "name" | "value">[],
  memberId: string,
  reportDate: string,
  addMetric: (data: { member_id: string; type: "bp" | "sugar" | "temperature" | "spo2" | "weight"; value: Record<string, number>; recorded_at: string; notes?: string }) => Promise<string>
) {
  const saved: string[] = [];
  const recordedAt = new Date(reportDate || Date.now()).toISOString();

  // BP: look for systolic/diastolic or "blood pressure"
  const systolicMarker = markers.find((m) => /systolic|sys\s*bp/i.test(m.name));
  const diastolicMarker = markers.find((m) => /diastolic|dia\s*bp/i.test(m.name));
  const bpMarker = markers.find((m) => /blood\s*pressure|^bp$/i.test(m.name));

  if (systolicMarker && diastolicMarker) {
    const sys = parseFloat(systolicMarker.value);
    const dia = parseFloat(diastolicMarker.value);
    if (sys >= 60 && sys <= 250 && dia >= 40 && dia <= 150) {
      await addMetric({ member_id: memberId, type: "bp", value: { systolic: sys, diastolic: dia }, recorded_at: recordedAt, notes: "From lab report" });
      saved.push("BP");
    }
  } else if (bpMarker) {
    const bpMatch = bpMarker.value.match(/(\d+)\s*[\/\\]\s*(\d+)/);
    if (bpMatch) {
      const sys = parseInt(bpMatch[1]);
      const dia = parseInt(bpMatch[2]);
      if (sys >= 60 && sys <= 250 && dia >= 40 && dia <= 150) {
        await addMetric({ member_id: memberId, type: "bp", value: { systolic: sys, diastolic: dia }, recorded_at: recordedAt, notes: "From lab report" });
        saved.push("BP");
      }
    }
  }

  // Blood Sugar: fasting, random, post-prandial, glucose, HbA1c (convert)
  const sugarMarker = markers.find((m) =>
    /glucose|blood\s*sugar|fasting.*sugar|random.*sugar|fbs|rbs|ppbs|post.*prandial/i.test(m.name) &&
    !/hba1c|glycated/i.test(m.name)
  );
  if (sugarMarker) {
    const val = parseFloat(sugarMarker.value);
    if (val >= 30 && val <= 500) {
      await addMetric({ member_id: memberId, type: "sugar", value: { level: val }, recorded_at: recordedAt, notes: `From lab report (${sugarMarker.name})` });
      saved.push("Sugar");
    }
  }

  // Temperature
  const tempMarker = markers.find((m) => /temperature|temp|body\s*temp/i.test(m.name));
  if (tempMarker) {
    let val = parseFloat(tempMarker.value);
    // Convert Celsius to Fahrenheit if needed
    if (val >= 30 && val <= 45) val = val * 9 / 5 + 32;
    if (val >= 90 && val <= 110) {
      await addMetric({ member_id: memberId, type: "temperature", value: { temp: Math.round(val * 10) / 10 }, recorded_at: recordedAt, notes: "From lab report" });
      saved.push("Temperature");
    }
  }

  // SpO2
  const spo2Marker = markers.find((m) => /spo2|oxygen\s*sat|o2\s*sat|pulse\s*ox/i.test(m.name));
  if (spo2Marker) {
    const val = parseFloat(spo2Marker.value);
    if (val >= 70 && val <= 100) {
      await addMetric({ member_id: memberId, type: "spo2", value: { level: val }, recorded_at: recordedAt, notes: "From lab report" });
      saved.push("SpO2");
    }
  }

  // Weight
  const weightMarker = markers.find((m) => /^weight$|body\s*weight/i.test(m.name));
  if (weightMarker) {
    const val = parseFloat(weightMarker.value);
    if (val >= 1 && val <= 300) {
      await addMetric({ member_id: memberId, type: "weight", value: { weight: val }, recorded_at: recordedAt, notes: "From lab report" });
      saved.push("Weight");
    }
  }

  return saved;
}

interface LabMarker {
  name: string;
  value: string;
  unit?: string | null;
  refLow?: number | null;
  refHigh?: number | null;
  normal_range: string;
  status: "normal" | "low" | "high" | "critical";
  explanation: string;
  advice: string;
}

interface LabInsight {
  patient_name?: string;
  report_date?: string;
  lab_name?: string;
  markers: LabMarker[];
  summary: string;
  /** AI-generated warm doctor-explaining-to-patient paragraph (4-6 sentences).
   *  This is the headline insight the patient reads first — reads like a
   *  doctor explaining results across the table, not a transcript. */
  patient_summary?: string;
  urgent_attention?: string[];
}

const statusColors = {
  normal: { color: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200", icon: CheckCircle2, labelKey: "lab.normal" },
  low: { color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200", icon: ArrowDown, labelKey: "lab.low" },
  high: { color: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200", icon: ArrowUp, labelKey: "lab.high" },
  critical: { color: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200", icon: ShieldAlert, labelKey: "lab.critical" },
};

export default function LabInsightsPage() {
  return (
    <Suspense fallback={<div className="flex justify-center p-12"><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Loading Lab Insights" /></div>}>
      <LabInsightsForRequestedMember />
    </Suspense>
  );
}

function LabInsightsForRequestedMember() {
  const requestedMemberId = useSearchParams().get("memberId") ?? "";
  return <LabInsightsForm key={requestedMemberId} requestedMemberId={requestedMemberId} />;
}

function LabInsightsForm({ requestedMemberId }: { requestedMemberId: string }) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const { members: localMembers } = useMembers();
  const { members: accessibleMembers, userId, loading: accessLoading, error: accessError } = useAccessibleMembers();
  const allMembers = [
    ...accessibleMembers,
    ...localMembers.filter((member) => member.user_id === userId && !accessibleMembers.some((accessible) => accessible.id === member.id)).map((member) => ({ ...member, accessRole: "OWNER" as const, isShared: false, sharedByName: null })),
  ];
  const members = allMembers.filter((member) => member.accessRole !== "VIEWER");
  const requestedViewer = allMembers.some((member) => member.id === requestedMemberId && member.accessRole === "VIEWER");
  const canUpload = !accessLoading && !requestedViewer && members.length > 0;
  const { addRecord } = useRecords();
  const { addMetric } = useHealthMetrics();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [reportMode, setReportMode] = useState<"lab" | "diagnostic">("lab");
  const [diagnosticBusy, setDiagnosticBusy] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<UploadedMedicalFile | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageBlob, setImageBlob] = useState<File | null>(null);
  const [insights, setInsights] = useState<LabInsight | null>(null);
  const [memberSelection, setSelectedMemberId] = useState<string | null>(null);
  // Resolve the URL member when the family list loads, while allowing manual changes.
  const preferredMemberId = members.find((member) => member.id === requestedMemberId)?.id ?? "";
  const selectedMemberId = members.find((member) => member.id === memberSelection)?.id
    ?? (memberSelection === null ? preferredMemberId || (members.length === 1 ? members[0].id : "") : "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [trendRefreshCount, setTrendRefreshCount] = useState(0);
  const [trendMemberId, setTrendMemberId] = useState("");
  // Review the extracted values before saving them to the member's records.
  const [review, setReview] = useState<{ reportDate: string; labName: string; markers: ReviewedBiomarker[] } | null>(null);
  const [hasMarkerEdits, setHasMarkerEdits] = useState(false);
  const [pendingRecord, setPendingRecord] = useState<{ id: string; createdLocally: boolean } | null>(null);
  // Multi-page PDF progress state
  const [pageProgress, setPageProgress] = useState<{ current: number; total: number; stage: "rendering" | "analyzing" | "" }>({ current: 0, total: 0, stage: "" });

  // Live count of saved lab_reports for the selected member, used to
  // gate the "Compare with Previous Report" button — only show it once
  // the member has at least 2 reports (one prior + the one just saved).
  // Reactive via Dexie's useLiveQuery so it updates instantly after save.
  const memberLabReportCount = useLiveQuery(
    async () => {
      if (!selectedMemberId) return 0;
      const recs = await db.records
        .where("member_id")
        .equals(selectedMemberId)
        .filter((r) => !r.is_deleted && r.type === "lab_report")
        .toArray();
      return recs.length;
    },
    [selectedMemberId]
  ) ?? 0;

  function initializeLabReview(analysis: LabInsight) {
    setInsights(analysis);
    setReview({
      reportDate: getReviewReportDate(analysis.report_date),
      labName: analysis.lab_name || "",
      markers: analysis.markers.filter((marker) => typeof marker?.name === "string" && marker.name.trim()).map(createReviewedBiomarker),
    });
    setHasMarkerEdits(false);
  }

  function updateReviewedBiomarker(index: number, field: "canonicalName" | "result" | "unit", value: string) {
    setReview((previous) => previous ? {
      ...previous,
      markers: previous.markers.map((marker, position) => position === index ? {
        ...marker,
        [field]: value,
        status: null,
        explanation: "",
        advice: "",
      } : marker),
    } : previous);
    setHasMarkerEdits(true);
  }

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canUpload) return;

    e.target.value = "";
    try {
      validateMedicalFile(file);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Choose a valid report file.");
      return;
    }
    setPendingAttachment(null);
    setImageBlob(file);
    setSaved(false);
    setInsights(null);
    setReview(null);
    setHasMarkerEdits(false);
    setPendingRecord(null);
    e.target.value = "";

    // Auto-select self member if only one
    if (members.length === 1) {
      setSelectedMemberId(members[0].id);
    }

    if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
      setPreviewUrl(null);
      await analyzePdfReport(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        setPreviewUrl(dataUrl);
        analyzeImageReport(dataUrl);
      };
      reader.readAsDataURL(file);
    }
  };

  const autoSelectMemberFromReport = (patientName: string) => {
    if (!patientName || members.length <= 1 || selectedMemberId) return;
    const pname = patientName.toLowerCase().trim();
    const match = members.find((m) => {
      const name = m.name.toLowerCase().trim();
      const firstName = name.split(" ")[0];
      const patientFirst = pname.split(" ")[0];
      return (
        name === pname ||
        name.includes(pname) ||
        pname.includes(name) ||
        firstName === patientFirst ||
        pname.includes(firstName) ||
        firstName.includes(patientFirst)
      );
    });
    if (match) {
      setSelectedMemberId(match.id);
      toast.info(`Auto-selected ${match.name} (matched "${patientName}")`);
    }
  };

  // Single-image analysis (JPG/PNG photos)
  const analyzeImageReport = async (dataUrl: string) => {
    setIsAnalyzing(true);
    setPageProgress({ current: 0, total: 1, stage: "analyzing" });
    try {
      const payload = await compressDataUrl(dataUrl, 1600, 0.85);
      const { createClient } = await import("@/lib/supabase/client");
      const { data: { session } } = await createClient().auth.getSession();

      const res = await fetch("/api/lab-insights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ image: payload, locale, memberId: selectedMemberId || undefined }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (handleQuotaError(err)) return;
        toast.error(err.error || "Failed to analyze report");
        return;
      }

      const data = await res.json();
      if (!Array.isArray(data.markers) || !data.markers.some((marker: LabMarker) => typeof marker?.name === "string" && marker.name.trim())) {
        toast.error("Couldn't read any markers from the report. Try a clearer scan.");
        return;
      }
      initializeLabReview(data);
      if (data.patient_name) autoSelectMemberFromReport(data.patient_name);

      const abnormal = (data.markers || []).filter((m: LabMarker) => m.status !== "normal").length;
      if (abnormal > 0) toast.warning(`${abnormal} marker(s) need attention`);
      else toast.success("All markers look normal!");
    } catch {
      toast.error("Failed to analyze. Check internet connection.");
    } finally {
      setIsAnalyzing(false);
      setPageProgress({ current: 0, total: 0, stage: "" });
    }
  };

  // Multi-page PDF analysis: render each page -> Gemini -> merge results
  const analyzePdfReport = async (file: File) => {
    setIsAnalyzing(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const { data: { session } } = await createClient().auth.getSession();
      const authHeaders: Record<string, string> = { "Content-Type": "application/json" };
      if (session?.access_token) authHeaders["Authorization"] = `Bearer ${session.access_token}`;

      // Pipeline: as each page finishes rendering, fire its Gemini call
      // immediately — don't wait for all pages to render first.
      const { streamPdfPages, MAX_PDF_PAGES } = await import("@/lib/pdf/extract-pages");

      // Per-page analyzer with retry logic:
      // - 5xx or network errors: retry once
      // - Response parsed but markers[] empty: retry up to twice (dense CBC
      //   pages occasionally return empty on first pass due to token caps)
      type PdfPageResult = { pageNum: number; data: Partial<LabInsight> | null };
      const analyzePage = async (p: { pageNum: number; totalPages: number; dataUrl: string }, attempt = 0): Promise<PdfPageResult> => {
        const MAX_ATTEMPTS = 3;
        try {
          const res = await fetch("/api/lab-insights", {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({ image: p.dataUrl, locale, memberId: selectedMemberId || undefined }),
          });
          if (!res.ok) {
            // Quota exceeded = hard stop. Don't retry, don't continue — show
            // upgrade toast via handleQuotaError on the first page that trips.
            if (res.status === 429) {
              const body = await res.json().catch(() => ({}));
              if (body && body.error === "QUOTA_EXCEEDED") {
                handleQuotaError(body);
                return { pageNum: p.pageNum, data: null };
              }
              // Non-quota 429 (Gemini rate limit) — retry as before
              if (attempt < MAX_ATTEMPTS - 1) {
                await new Promise((r) => setTimeout(r, 1500 + attempt * 1000));
                return analyzePage(p, attempt + 1);
              }
            }
            if (attempt < MAX_ATTEMPTS - 1 && res.status >= 500) {
              await new Promise((r) => setTimeout(r, 1500 + attempt * 1000));
              return analyzePage(p, attempt + 1);
            }
            console.warn(`Page ${p.pageNum} failed with status ${res.status} after ${attempt + 1} attempts`);
            return { pageNum: p.pageNum, data: null };
          }
          const data = await res.json();
          // If the response has NO markers AND NO patient info, the page
          // likely dropped out due to token limit or parse failure. Retry.
          const hasAnything = (Array.isArray(data.markers) && data.markers.length > 0)
            || data.patient_name
            || data.lab_name;
          if (!hasAnything && attempt < MAX_ATTEMPTS - 1) {
            console.warn(`Page ${p.pageNum} returned empty — retrying (attempt ${attempt + 2})`);
            await new Promise((r) => setTimeout(r, 800));
            return analyzePage(p, attempt + 1);
          }
          return { pageNum: p.pageNum, data };
        } catch (err) {
          if (attempt < MAX_ATTEMPTS - 1) {
            await new Promise((r) => setTimeout(r, 1500 + attempt * 1000));
            return analyzePage(p, attempt + 1);
          }
          console.warn(`Page ${p.pageNum} error after ${attempt + 1} attempts:`, err);
          return { pageNum: p.pageNum, data: null };
        }
      };

      setPageProgress({ current: 0, total: 0, stage: "rendering" });
      const analysisPromises: Promise<PdfPageResult>[] = [];
      let totalPages = 0;
      let firstPagePreviewSet = false;
      let analyzedCount = 0;

      try {
        totalPages = await streamPdfPages(
          file,
          // Each page fires as soon as it's rendered — kick off analysis immediately
          (p) => {
            if (!firstPagePreviewSet) {
              setPreviewUrl(p.dataUrl);
              firstPagePreviewSet = true;
            }
            // Switch to "analyzing" stage once first page starts analysis
            setPageProgress((prev) => ({
              current: prev.current,
              total: p.totalPages,
              stage: "analyzing",
            }));
            const promise = analyzePage(p).then((result) => {
              analyzedCount++;
              setPageProgress({
                current: analyzedCount,
                total: p.totalPages,
                stage: "analyzing",
              });
              return result;
            });
            analysisPromises.push(promise);
          },
          // onProgress during render (only shown while analyzing hasn't started yet)
          (rendered, total) => {
            setPageProgress((prev) => prev.stage === "rendering" ? { current: rendered, total, stage: "rendering" } : prev);
          }
        );
      } catch (err) {
        console.error("PDF render failed:", err);
        toast.error("Couldn't open PDF. Try uploading each page as an image instead.");
        return;
      }

      if (totalPages === 0) {
        toast.error("PDF has no readable pages.");
        return;
      }

      if (totalPages >= MAX_PDF_PAGES) {
        toast.info(`Report has many pages — reading first ${MAX_PDF_PAGES}`);
      }

      const aggregated: LabInsight = {
        markers: [],
        summary: "",
        urgent_attention: [],
      };
      // Dedup key = canonical(name) + "|" + canonical(value). Same marker with
      // same value across pages (summary + detail page) collapses into one.
      // Same marker with DIFFERENT values (rare — but happens with re-tests)
      // stays as separate entries. Canonical strips punctuation/whitespace so
      // "Haemoglobin (Hb)" and "Haemoglobin(Hb)" match.
      const canonical = (s: string) =>
        String(s || "").toLowerCase().replace(/[\s().,/\\-]+/g, "").trim();
      const markersByKey = new Map<string, LabMarker>();
      let failedCount = 0;

      const allResults = await Promise.all(analysisPromises);

      // Sort by page number so markers appear in document order
      allResults.sort((a, b) => a.pageNum - b.pageNum);

      // Aggregate markers + metadata across pages. The per-page
      // patient_summary fields are intentionally discarded — a single page
      // can only see its own markers, so a CBC-page summary would miss the
      // dyslipidemia on the lipid page. We make one final holistic call
      // below that sees the FULL marker set.
      for (const result of allResults) {
        if (!result.data) {
          failedCount++;
          continue;
        }
        const pageData = result.data;

        if (!aggregated.patient_name && pageData.patient_name) aggregated.patient_name = pageData.patient_name;
        if (!aggregated.lab_name && pageData.lab_name) aggregated.lab_name = pageData.lab_name;
        if (!aggregated.report_date && pageData.report_date) aggregated.report_date = pageData.report_date;

        if (Array.isArray(pageData.markers)) {
          for (const m of pageData.markers) {
            if (!m || typeof m.name !== "string" || !m.name.trim()) continue;
            const key = `${canonical(m.name)}|${String(m.value).trim().toLowerCase()}|${m.unit || ""}`;
            const existing = markersByKey.get(key);
            if (!existing) {
              markersByKey.set(key, m);
            } else {
              // Keep the version with the more descriptive name
              // ("Haemoglobin (Hb)" > "Hb") and richer explanation.
              if (m.name.length > existing.name.length) existing.name = m.name;
              if ((m.explanation || "").length > (existing.explanation || "").length) {
                existing.explanation = m.explanation;
              }
              if (!existing.advice && m.advice) existing.advice = m.advice;
            }
          }
        }
      }

      aggregated.markers = Array.from(markersByKey.values());

      // Merge qualitative same-name rows. Some labs print one cell with two
      // qualities (e.g. RBC Morphology = "Normocytic / Normochromic") which
      // the AI may split into two rows with the same name and no numeric
      // range. Collapse those into a single row with comma-joined value.
      // Only applies when range is empty/dash and status is normal —
      // numeric markers with the same name but different values stay
      // separate (legitimate duplicates from re-tests).
      const isQualitativeRow = (m: LabMarker) => {
        const r = String(m.normal_range ?? "").trim();
        const { result } = splitBiomarkerResult(String(m.value ?? ""), m.unit);
        return (r === "" || r === "-" || r === "—") && m.status === "normal" && parseBiomarkerValue(result).value === null;
      };
      const qualitativeByName = new Map<string, LabMarker>();
      const merged: LabMarker[] = [];
      for (const m of aggregated.markers) {
        if (!isQualitativeRow(m)) {
          merged.push(m);
          continue;
        }
        const nameKey = canonical(m.name);
        const existing = qualitativeByName.get(nameKey);
        if (!existing) {
          qualitativeByName.set(nameKey, m);
          merged.push(m);
        } else if (canonical(existing.value) !== canonical(m.value)) {
          existing.value = `${existing.value}, ${m.value}`.trim();
        }
      }
      aggregated.markers = merged;

      if (failedCount > 0) {
        toast.warning(`${failedCount} page(s) couldn't be read. Results may be incomplete.`);
      }

      if (aggregated.markers.length === 0) {
        toast.error("Couldn't read any markers from the report. Try a clearer scan.");
        return;
      }

      // Step 3: sort markers by severity — critical first, normal last
      const severityRank: Record<string, number> = { critical: 0, high: 1, low: 2, normal: 3 };
      aggregated.markers.sort((a, b) => {
        const aRank = severityRank[a.status] ?? 4;
        const bRank = severityRank[b.status] ?? 4;
        return aRank - bRank;
      });

      // Step 4: generate overall summary from sorted markers
      aggregated.summary = buildLocalSummary(aggregated.markers);

      // Step 5: render extraction immediately so the user sees results
      // without waiting on the holistic summary call.
      initializeLabReview(aggregated);
      if (aggregated.patient_name) autoSelectMemberFromReport(aggregated.patient_name);

      const abnormal = aggregated.markers.filter((m) => m.status !== "normal").length;
      if (abnormal > 0) toast.warning(`${abnormal} marker(s) need attention`);
      else toast.success(`All ${aggregated.markers.length} markers look normal!`);

      // Step 6: holistic patient_summary — one final Gemini call that sees
      // ALL markers across pages, so it can group findings by body system
      // (cardiac on page 5 + liver on page 6 land in the same paragraph).
      // Without this, per-page summaries each see only a slice and call the
      // report "mostly fine" because their slice was fine. Async — render
      // markers first, summary streams in below.
      try {
        const summaryRes = await fetch("/api/lab-insights", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            mode: "summary",
            locale,
            memberId: selectedMemberId || undefined,
            markers: aggregated.markers.map((m) => ({
              name: m.name,
              value: m.value,
              normal_range: m.normal_range,
              status: m.status,
            })),
          }),
        });
        if (summaryRes.ok) {
          const sumData = await summaryRes.json();
          if (sumData.patient_summary) {
            setInsights((prev) => prev ? {
              ...prev,
              patient_summary: sumData.patient_summary,
              urgent_attention: Array.isArray(sumData.urgent_attention) && sumData.urgent_attention.length > 0
                ? sumData.urgent_attention
                : prev.urgent_attention,
            } : prev);
          }
        }
      } catch (e) {
        // Summary failure is non-fatal — markers + per-marker explanations
        // are still shown. Log for diagnosis.
        console.warn("Holistic summary failed:", e);
      }
    } catch (err) {
      console.error("PDF analysis failed:", err);
      toast.error("Failed to analyze PDF. Please try again.");
    } finally {
      setIsAnalyzing(false);
      setPageProgress({ current: 0, total: 0, stage: "" });
    }
  };

  const resetAll = () => {
    setPreviewUrl(null);
    setInsights(null);
    setReview(null);
    setHasMarkerEdits(false);
    setPendingRecord(null);
    setImageBlob(null);
    setPendingAttachment(null);
    setSelectedMemberId(null);
    setSaved(false);
    setSaving(false);
  };

  // Keep the existing local record flow and save the original file with the
  // reviewed biomarkers using the same record ID on the authenticated server.
  async function saveReviewedReport() {
    const selectedMember = members.find((member) => member.id === selectedMemberId);
    if (!selectedMember || !selectedMemberId || !insights || !review || saving || isAnalyzing || requestedViewer) return;
    const parsed = reviewedLabReportSchema.safeParse({
      ...review,
      patientName: insights.patient_name || "",
      summary: hasMarkerEdits ? "" : insights.summary || "",
      patientSummary: hasMarkerEdits ? "" : insights.patient_summary || "",
      urgentAttention: hasMarkerEdits ? [] : insights.urgent_attention || [],
    });
    if (!parsed.success) {
      toast.error("Enter a valid report date and a name and result for every marker.");
      return;
    }

    setSaving(true);
    const report = parsed.data;
    const recordFields = buildReviewedLabRecord(report);
    try {
      let recordId = pendingRecord?.id;
      let createdLocally = pendingRecord?.createdLocally ?? false;
      if (!recordId) {
        // Check server records as well as the owner's local cache for duplicates.
        const existingResponse = await fetch(`/api/members/${encodeURIComponent(selectedMemberId)}`, { cache: "no-store" });
        if (!existingResponse.ok) throw new Error("Couldn't load the member's records.");
        const result = await existingResponse.json() as { member: AccessibleMember; records: MemberHealthRecord[]; deletedRecordIds?: string[] };
        if (result.member.accessRole === "VIEWER") throw new Error("Forbidden");
        const local = selectedMember.isShared ? [] : await db.records.where("member_id").equals(selectedMemberId).filter((record) => !record.is_deleted).toArray();
        const existingRecords = [...result.records, ...local.filter((record) => !result.records.some((server) => server.id === record.id) && !result.deletedRecordIds?.includes(record.id))]
          .filter((record) => record.type === "lab_report" && record.visit_date === report.reportDate
            && (record.hospital_name || "").toLowerCase() === report.labName.toLowerCase());

        // An identical local record can be retried if its cloud save failed.
        const identicalRecord = existingRecords.find((record) => record.notes === recordFields.notes);
        if (existingRecords.length && (!identicalRecord || result.records.some((record) => record.id === identicalRecord.id && record.fileKey))) {
          toast.error("This lab report is already saved (same date and lab).");
          return;
        }

        recordId = identicalRecord?.id ?? (selectedMember.isShared ? crypto.randomUUID() : await addRecord({ member_id: selectedMemberId, ...recordFields }, imageBlob ? [imageBlob] : undefined));
        createdLocally = !selectedMember.isShared && !identicalRecord;
        setPendingRecord({ id: recordId, createdLocally });
      }

      let attachment = pendingAttachment;
      if (!attachment) {
        if (!imageBlob) throw new Error("Choose the original report file.");
        attachment = await uploadOriginalMedicalFile(imageBlob, selectedMemberId, recordId);
        setPendingAttachment(attachment);
      }
      const response = await fetch("/api/lab-insights/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId: selectedMemberId, healthRecordId: recordId, report, attachment }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        toast.error(error.error || "Couldn't save biomarkers. Retry the save to finish syncing.");
        return;
      }

      const savedReport = await response.json();
      const memberName = members.find((member) => member.id === selectedMemberId)?.name || "member";
      let savedVitals: string[] = [];
      try {
        // A repeated upload of a previously saved report must not add its vitals again.
        if (!selectedMember.isShared && (createdLocally || !savedReport.previouslySaved)) {
          savedVitals = await autoSaveVitalsFromMarkers(report.markers.map((marker) => ({
            name: normalizeBiomarkerName(marker.canonicalName),
            value: [marker.result, marker.unit].filter(Boolean).join(" "),
          })), selectedMemberId, report.reportDate, addMetric);
        }
      } catch (error) {
        console.error("Lab vitals save failed:", error);
        toast.warning("Report and biomarkers saved. Some vitals couldn't be saved.");
      }
      const vitalsMessage = savedVitals.length ? ` + ${savedVitals.join(", ")} added to Vitals` : "";
      setSaved(true);
      setTrendMemberId(selectedMemberId);
      setTrendRefreshCount((count) => count + 1);
      toast.success(`Lab report and biomarkers saved for ${memberName}${vitalsMessage}`, {
        action: { label: "View", onClick: () => router.push(`/family/${selectedMemberId}`) },
      });
    } catch (error) {
      console.error("Save failed:", error);
      toast.error(error instanceof Error ? error.message : "Failed to save report. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const reviewLocked = isAnalyzing || saving || saved || Boolean(pendingRecord);

  return (
    <div>
      <AppHeader title={t("lab.title")} showBack />
      <div className="p-4 space-y-4">
        {/* Upload Section */}
        {accessLoading && <p className="text-sm text-muted-foreground">Loading profile access…</p>}
        {accessError && <p className="text-sm text-destructive" role="alert">{accessError}</p>}
        {requestedViewer && <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">You have Viewer access to this profile. Its saved results and AI insights are available below.</p>}
        {canUpload && !insights && !isAnalyzing && (
          <fieldset className="space-y-2" disabled={diagnosticBusy}>
            <legend className="text-sm font-semibold">Report type</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button type="button" variant={reportMode === "lab" ? "default" : "outline"} aria-pressed={reportMode === "lab"} className="min-h-12 h-auto whitespace-normal" onClick={() => setReportMode("lab")}>Lab Blood/Urine Report</Button>
              <Button type="button" variant={reportMode === "diagnostic" ? "default" : "outline"} aria-pressed={reportMode === "diagnostic"} className="min-h-12 h-auto whitespace-normal" onClick={() => setReportMode("diagnostic")}>Scan / Diagnostic Report (USG, ECG, Echo, X-Ray)</Button>
            </div>
          </fieldset>
        )}
        {reportMode === "diagnostic" && canUpload && <DiagnosticReportUpload
          members={members} memberId={selectedMemberId} onMemberChange={setSelectedMemberId} onBusyChange={setDiagnosticBusy}
        />}
        {reportMode === "lab" && !insights && !isAnalyzing && canUpload && (
          <>
            <Card className="bg-primary/5 border-primary/20">
              <CardContent className="py-3">
                <div className="flex items-start gap-2">
                  <Info className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                  <p className="text-sm text-muted-foreground">
                    Upload your lab report and AI will explain every marker in simple language —
                    what&apos;s normal, what needs attention, and what to do next.
                  </p>
                </div>
              </CardContent>
            </Card>

            <div className="space-y-1.5">
              <label htmlFor="lab-upload-member" className="text-sm font-medium">Upload for</label>
              <select id="lab-upload-member" className="w-full rounded-xl border bg-background px-3 py-2.5 text-sm" value={selectedMemberId || ""} onChange={(event) => setSelectedMemberId(event.target.value)}>
                <option value="">Select after analysis</option>
                {members.map((member) => <option key={member.id} value={member.id}>{member.name}{member.isShared ? " (Co-Manager)" : ""}</option>)}
              </select>
            </div>

            <Card
              className="cursor-pointer hover:border-primary transition-colors"
              onClick={() => fileInputRef.current?.click()}
            >
              <CardContent className="flex flex-col items-center py-12">
                <div className="rounded-full bg-primary/10 p-6 mb-4">
                  <Upload className="h-10 w-10 text-primary" />
                </div>
                <h3 className="font-semibold text-lg mb-1">{t("lab.upload")}</h3>
                <p className="text-sm text-muted-foreground text-center">
                  {t("lab.upload_desc")}
                </p>
                {selectedMemberId && <p className="mt-3 text-sm font-semibold text-primary">Uploading for {members.find((member) => member.id === selectedMemberId)?.name}</p>}
              </CardContent>
            </Card>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              onChange={handleUpload}
              className="hidden"
            />
          </>
        )}

        {/* Loading with page-by-page progress */}
        {isAnalyzing && (
          <div className="flex flex-col items-center py-12 space-y-4">
            {previewUrl ? (
              <div className="w-24 h-32 rounded-xl overflow-hidden border shadow">
                <img src={previewUrl} alt="" className="w-full h-full object-cover" />
              </div>
            ) : (
              <div className="w-24 h-32 rounded-xl border shadow flex items-center justify-center bg-muted">
                <FileText className="h-10 w-10 text-muted-foreground" />
              </div>
            )}
            <Loader2 className="h-8 w-8 animate-spin text-primary" />

            {pageProgress.total > 0 ? (
              <>
                <p className="text-sm font-medium">
                  {pageProgress.stage === "rendering"
                    ? `Preparing page ${pageProgress.current} of ${pageProgress.total}`
                    : `Reading page ${pageProgress.current} of ${pageProgress.total}`}
                </p>
                {/* Progress bar */}
                <div className="w-full max-w-xs h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300"
                    style={{
                      width: `${Math.round((pageProgress.current / pageProgress.total) * 100)}%`,
                    }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {pageProgress.stage === "rendering"
                    ? "Converting PDF to readable images..."
                    : "Extracting every marker. This preserves accuracy."}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">{t("lab.analyzing")}</p>
                <p className="text-xs text-muted-foreground">Reading markers and checking ranges</p>
              </>
            )}
          </div>
        )}

        {/* Results */}
        {insights && review && (
          <>
            {/* Report Header */}
            <Card>
              <CardContent className="py-3">
                <div className="flex items-start gap-3">
                  {previewUrl && (
                    <div className="w-12 h-16 rounded-lg overflow-hidden border shrink-0">
                      <img src={previewUrl} alt="" className="w-full h-full object-cover" />
                    </div>
                  )}
                  <div>
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-primary" />
                      <h3 className="font-semibold">Lab Report Analysis</h3>
                    </div>
                    {insights.patient_name && (
                      <p className="text-sm text-muted-foreground">Patient: {insights.patient_name}</p>
                    )}
                    {review.labName && (
                      <p className="text-xs text-muted-foreground">{review.labName}</p>
                    )}
                    {review.reportDate && (
                      <p className="text-xs text-muted-foreground">Date: {review.reportDate}</p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Doctor's Note — AI-generated warm explanation, the headline
                a patient reads first. Renders above urgent-attention so it
                sets the tone before any red banner. */}
            {!hasMarkerEdits && insights.patient_summary && (
              <Card className="border-primary/30 bg-primary/5">
                <CardContent className="py-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Sparkles className="h-4 w-4 text-primary" />
                    <p className="text-sm font-semibold text-primary">
                      Doctor&apos;s Note
                    </p>
                  </div>
                  <p className="text-sm leading-relaxed whitespace-pre-line">
                    {insights.patient_summary}
                  </p>
                </CardContent>
              </Card>
            )}

            {/* Urgent Attention */}
            {!hasMarkerEdits && insights.urgent_attention && insights.urgent_attention.length > 0 && (
              <Card className="border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950">
                <CardContent className="py-3">
                  <div className="flex items-center gap-2 mb-2">
                    <ShieldAlert className="h-4 w-4 text-red-600" />
                    <p className="text-sm font-semibold text-red-700 dark:text-red-400">
                      {t("lab.urgent")}
                    </p>
                  </div>
                  {insights.urgent_attention.map((item, i) => (
                    <p key={i} className="text-sm text-red-600 dark:text-red-400">• {item}</p>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* One-line headline summary — kept as a quick stat strip below
                the Doctor's Note. Hidden if patient_summary exists to avoid
                redundancy. */}
            {!hasMarkerEdits && insights.summary && !insights.patient_summary && (
              <Card className="bg-muted/50">
                <CardContent className="py-3">
                  <p className="text-sm">{insights.summary}</p>
                </CardContent>
              </Card>
            )}

            {/* Quick Stats */}
            {review.markers.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {["normal", "low", "high", "critical"].map((status) => {
                  const count = review.markers.filter((m) => m.status === status).length;
                  const config = statusColors[status as keyof typeof statusColors];
                  const Icon = config.icon;
                  return (
                    <div key={status} className={`rounded-lg p-2 text-center ${config.color}`}>
                      <Icon className="h-4 w-4 mx-auto mb-0.5" />
                      <p className="text-lg font-bold">{count}</p>
                      <p className="text-[10px]">{t(config.labelKey)}</p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Review report metadata and the normalized results before saving. */}
            <Card>
              <CardContent className="space-y-3 py-4">
                <h3 className="font-semibold text-sm">{saved ? "Report details" : "Review report details"}</h3>
                {!saved && <p className="text-xs text-muted-foreground">Check the date, laboratory and extracted results against your original report before saving.</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium">
                    <span>Report date</span>
                    <input type="date" required disabled={reviewLocked} value={review.reportDate}
                      onChange={(event) => setReview((previous) => previous ? { ...previous, reportDate: event.target.value } : previous)}
                      className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm disabled:opacity-70" />
                  </label>
                  <label className="space-y-1 text-xs font-medium">
                    <span>Lab name</span>
                    <input type="text" disabled={reviewLocked} value={review.labName} placeholder="Laboratory name"
                      onChange={(event) => setReview((previous) => previous ? { ...previous, labName: event.target.value } : previous)}
                      className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm disabled:opacity-70" />
                  </label>
                </div>
              </CardContent>
            </Card>

            {/* Keep each printed name visible next to its editable canonical name. */}
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{saved ? "Biomarkers" : "Review biomarkers"} ({review.markers.length})</h3>
              {hasMarkerEdits && <p className="text-xs text-muted-foreground">Edited results have no AI status or explanation. Check them against the printed reference ranges.</p>}
              {review.markers.map((marker, index) => ({ marker, index })).sort((a, b) => {
                const rank: Record<string, number> = { critical: 0, high: 1, low: 2, normal: 3 };
                // Keep the original row order stable while users type corrections.
                const original = insights.markers;
                return (rank[original[a.index]?.status] ?? 4) - (rank[original[b.index]?.status] ?? 4);
              }).map(({ marker, index }) => {
                const config = marker.status ? statusColors[marker.status] : null;
                const Icon = config?.icon;
                return (
                  <Card key={index}>
                    <CardContent className="space-y-2 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs text-muted-foreground">Printed: <span className="font-medium text-foreground">{marker.originalName}</span></p>
                        {config && Icon ? <Badge className={`${config.color} text-[10px] gap-1`}>
                          <Icon className="h-3 w-3" /> {t(config.labelKey)}
                        </Badge> : <Badge variant="outline" className="text-[10px]">Status unconfirmed</Badge>}
                      </div>
                      <label className="block space-y-1 text-xs font-medium">
                        <span>Canonical name</span>
                        <input type="text" required disabled={reviewLocked} value={marker.canonicalName}
                          onChange={(event) => updateReviewedBiomarker(index, "canonicalName", event.target.value)}
                          onBlur={(event) => {
                            const normalized = normalizeBiomarkerName(event.target.value);
                            if (normalized !== event.target.value) updateReviewedBiomarker(index, "canonicalName", normalized);
                          }}
                          className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm font-medium disabled:opacity-70" />
                      </label>
                      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
                        <label className="space-y-1 text-xs font-medium">
                          <span>Result</span>
                          <input type="text" required disabled={reviewLocked} value={marker.result}
                            onChange={(event) => updateReviewedBiomarker(index, "result", event.target.value)}
                            className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm font-semibold tabular-nums disabled:opacity-70" />
                        </label>
                        <label className="space-y-1 text-xs font-medium">
                          <span>Unit</span>
                          <input type="text" disabled={reviewLocked} value={marker.unit} placeholder="If printed"
                            onChange={(event) => updateReviewedBiomarker(index, "unit", event.target.value)}
                            className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm disabled:opacity-70" />
                        </label>
                      </div>
                      <p className="text-xs text-muted-foreground">{t("lab.normal_range")}: {marker.normalRange || "—"}</p>
                      {marker.explanation && <p className="text-sm text-muted-foreground">{marker.explanation}</p>}
                      {marker.status && marker.status !== "normal" && marker.advice && (
                        <p className="text-xs bg-muted p-1.5 rounded">
                          💡 {marker.advice}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            {/* ─── Save to Family Member ─────────────────────────── */}
            {!saved ? (
              <Card className="border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30">
                <CardContent className="py-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Save className="h-4 w-4 text-blue-600" />
                    <span className="text-sm font-semibold text-blue-800 dark:text-blue-300">
                      Save this report
                    </span>
                  </div>

                  <Select disabled={reviewLocked} value={selectedMemberId} onValueChange={(v) => setSelectedMemberId(v || "")}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select family member" />
                    </SelectTrigger>
                    <SelectContent>
                      {members.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {pendingRecord && !saving && (
                    <p className="text-xs text-muted-foreground">Retry to finish saving the report and biomarkers.</p>
                  )}

                  <Button
                    className="w-full"
                    disabled={!selectedMemberId || !review.markers.length || !review.reportDate || saving || isAnalyzing}
                    onClick={saveReviewedReport}
                  >
                    {saving ? (
                      <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</>
                    ) : (
                      <><Save className="h-4 w-4 mr-2" />{pendingRecord ? "Retry report save" : "Save to Records"}</>
                    )}
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card className="border-green-200 dark:border-green-800 bg-green-50/50 dark:bg-green-950/30">
                <CardContent className="py-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Check className="h-5 w-5 text-green-600" />
                    <span className="text-sm font-semibold text-green-800 dark:text-green-300">
                      Report saved to {members.find((m) => m.id === selectedMemberId)?.name || "member"}&apos;s records
                    </span>
                  </div>
                  {/* Compare button — only when this member has 2+ saved
                      lab_reports (this one + at least one prior).
                      Hidden on the first-ever report (nothing to compare). */}
                  {selectedMemberId && memberLabReportCount >= 2 && (
                    <Button
                      variant="default"
                      size="sm"
                      className="w-full"
                      onClick={() => router.push(`/lab-compare/${selectedMemberId}`)}
                    >
                      <ArrowLeftRight className="h-4 w-4 mr-2" />
                      Compare with Previous Report
                    </Button>
                  )}
                  {selectedMemberId && memberLabReportCount === 1 && (
                    <p className="text-xs text-muted-foreground">
                      First report saved. Upload another report later to see
                      what improved or worsened over time.
                    </p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Actions */}
            <Button variant="outline" className="w-full" disabled={saving || isAnalyzing} onClick={resetAll}>
              Analyze Another Report
            </Button>

            <p className="text-[10px] text-center text-muted-foreground px-4">
              AI-generated analysis for reference only. Always consult your doctor for medical decisions.
            </p>
          </>
        )}

        <TrendsAndAIInsights key={trendRefreshCount} members={allMembers} preferredMemberId={trendMemberId || requestedMemberId} />
      </div>
    </div>
  );
}

// Build a simple summary from aggregated markers (no extra AI call)
function buildLocalSummary(markers: LabMarker[]): string {
  const abnormal = markers.filter((m) => m.status !== "normal");
  if (abnormal.length === 0) {
    return `All ${markers.length} markers are within normal ranges. Your report looks healthy overall.`;
  }
  const critical = abnormal.filter((m) => m.status === "critical");
  const high = abnormal.filter((m) => m.status === "high");
  const low = abnormal.filter((m) => m.status === "low");

  const parts: string[] = [];
  if (critical.length > 0) {
    parts.push(`${critical.length} critical marker(s): ${critical.map((m) => m.name).join(", ")} — consult a doctor immediately.`);
  }
  if (high.length > 0) {
    parts.push(`${high.length} high: ${high.slice(0, 4).map((m) => m.name).join(", ")}${high.length > 4 ? "..." : ""}.`);
  }
  if (low.length > 0) {
    parts.push(`${low.length} low: ${low.slice(0, 4).map((m) => m.name).join(", ")}${low.length > 4 ? "..." : ""}.`);
  }
  parts.push(`${markers.length - abnormal.length} of ${markers.length} markers are normal. Please review abnormal values with your doctor.`);
  return parts.join(" ");
}

