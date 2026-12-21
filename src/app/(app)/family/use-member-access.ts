"use client";

import { useEffect, useState } from "react";
import type { HealthRecord, Member, Medicine } from "@/lib/db/schema";
import type { MemberAccessRole } from "@/lib/auth/member-access";

export type AccessibleMember = Member & {
  selfUserId: string | null;
  isClaimable?: boolean;
  accessRole: MemberAccessRole;
  isShared: boolean;
  sharedByName: string | null;
};

export type MemberHealthRecord = HealthRecord & {
  fileUrl?: string | null;
  fileKey?: string | null;
  fileName?: string | null;
  fileMimeType?: string | null;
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
