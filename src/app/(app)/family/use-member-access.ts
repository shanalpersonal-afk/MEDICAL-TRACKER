"use client";

import { useEffect, useState } from "react";
import type { HealthRecord, Member, Medicine } from "@/lib/db/schema";
import type { ExtractionMeta } from "@/app/api/lab-insights/extraction-meta";
import type { MemberAccessRole } from "@/lib/auth/member-access";

export type AccessibleMember = Member & {
  selfUserId: string | null;
  isClaimable?: boolean;
  accessRole: MemberAccessRole;
  isShared: boolean;
  sharedByName: string | null;
};

export type MemberHealthRecord = HealthRecord & {
  specialty?: string | null;
  doctorName?: string | null;
  facilityName?: string | null;
  structuredData?: {
    testsAdvised?: string[];
    completedTests?: string[];
    instructions?: string[];
    diagnosis?: string | null;
    impression?: string | null;
    keyFindings?: string[];
    reportType?: string;
    labName?: string;
    markerCount?: number;
    flaggedCount?: number;
    panelNames?: string[];
    [field: string]: unknown;
  } | null;
  medicines?: {
    id: string;
    name: string;
    dosage: string | null;
    frequency: string | null;
    courseType: string;
    isActive: boolean;
  }[];
  fileUrl?: string | null;
  fileKey?: string | null;
  fileName?: string | null;
  fileMimeType?: string | null;
  extractionMeta?: ExtractionMeta | null;
};

// Keep shared profiles in memory so a revoked grant is checked again when opened.
export function useAccessibleMembers() {
  const [data, setData] = useState<{ userId: string; members: AccessibleMember[] } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let requestNumber = 0;
    setLoading(true);
    async function load() {
      const currentRequest = ++requestNumber;
      try {
        const response = await fetch("/api/members", { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Couldn't load members.");
        if (!controller.signal.aborted && currentRequest === requestNumber) {
          setData(result);
          setError("");
        }
      } catch (error) {
        if (!controller.signal.aborted && currentRequest === requestNumber) {
          setData(null);
          setError(error instanceof Error ? error.message : "Couldn't load members.");
        }
      } finally {
        if (!controller.signal.aborted && currentRequest === requestNumber) setLoading(false);
      }
    }
    void load();
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.removeEventListener("focus", load);
    };
  }, [revision]);

  return { members: data?.members ?? [], userId: data?.userId, loading, error, reload: () => setRevision((value) => value + 1) };
}

export function useAccessibleMember(memberId: string) {
  const [data, setData] = useState<{ member: AccessibleMember; records: MemberHealthRecord[]; deletedRecordIds?: string[]; medicines: Medicine[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let requestNumber = 0;
    setLoading(true);
    setData(null);
    async function load() {
      const currentRequest = ++requestNumber;
      try {
        const response = await fetch(`/api/members/${encodeURIComponent(memberId)}`, { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Couldn't load profile.");
        // Fetch audit metadata through a member-authorized Lab Insights route.
        // Match the original file key so concurrent replacements cannot show stale audit results.
        try {
          const auditResponse = await fetch(`/api/lab-insights/extraction-meta?memberId=${encodeURIComponent(memberId)}`, { cache: "no-store", signal: controller.signal });
          if (auditResponse.ok) {
            const audit: { id: string; fileKey: string | null; extractionMeta: ExtractionMeta }[] = await auditResponse.json();
            const byId = new Map(audit.map((item) => [item.id, item]));
            result.records = (result.records as MemberHealthRecord[]).map((record) => {
              const item = byId.get(record.id);
              return item && item.fileKey === record.fileKey ? { ...record, extractionMeta: item.extractionMeta } : record;
            });
          }
        } catch (error) {
          if (!controller.signal.aborted) console.warn("Couldn't load report extraction metadata:", error);
        }
        if (!controller.signal.aborted && currentRequest === requestNumber) {
          setData(result);
          setError("");
        }
      } catch (error) {
        if (!controller.signal.aborted && currentRequest === requestNumber) {
          setData(null);
          setError(error instanceof Error ? error.message : "Couldn't load profile.");
        }
      } finally {
        if (!controller.signal.aborted && currentRequest === requestNumber) setLoading(false);
      }
    }
    void load();
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.removeEventListener("focus", load);
    };
  }, [memberId, revision]);

  return { data, loading, error, reload: () => setRevision((value) => value + 1) };
}
