"use client";

import { useEffect, useState } from "react";
import { advisedTestMatchScore, type PendingAdvisedTest } from "@/app/api/members/[id]/records/timeline";

type Selection = Pick<PendingAdvisedTest, "sourceRecordId" | "test">;

export function AdvisedTestSelector({ memberId, requested, reportText, selected, onChange, locked }: {
  memberId: string;
  requested?: Selection;
  reportText: string;
  selected: Selection[];
  onChange: (tests: Selection[]) => void;
  locked: boolean;
}) {
  const [pending, setPending] = useState<PendingAdvisedTest[]>([]);
  const [failed, setFailed] = useState(false);
  const [edited, setEdited] = useState(false);
  const requestedTest = requested?.test;
  const sourceRecordId = requested?.sourceRecordId;

  // Load only the selected member's pending visits, independently of the timeline page.
  useEffect(() => {
    const controller = new AbortController();
    async function loadPendingTests() {
      try {
        const response = await fetch(`/api/members/${encodeURIComponent(memberId)}/records?pendingTests=1`, {
          signal: controller.signal, cache: "no-store",
        });
        if (!response.ok) throw new Error("Unable to load pending tests.");
        const result = await response.json();
        if (!controller.signal.aborted) setPending(result.pendingTests);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void loadPendingTests();
    return () => controller.abort();
  }, [memberId]);

  // An explicit visit takes priority. Never override a manual selection during review edits.
  useEffect(() => {
    if (!pending.length || edited || locked) return;
    const requestedVisit = pending.find((item) => item.sourceRecordId === sourceRecordId && item.test === requestedTest);
    const matches = requestedVisit ? [requestedVisit] : pending.filter(({ test }) => advisedTestMatchScore(test, reportText));
    onChange(matches.map(({ sourceRecordId, test }) => ({ sourceRecordId, test })));
  }, [pending, edited, locked, sourceRecordId, requestedTest, reportText, onChange]);

  if (failed) return <p role="status" className="text-sm">Couldn’t load advised tests. You can link this report from Timeline.</p>;
  if (!pending.length) return null;
  return <fieldset disabled={locked} className="space-y-2">
    <legend className="text-sm font-semibold">Marks Advised Test Complete</legend>
    <div className="flex flex-wrap gap-2">
      {pending.map(({ test, sourceRecordId, visitDate }) => {
        const matches = (item: Selection) => item.test === test && item.sourceRecordId === sourceRecordId;
        const checked = selected.some(matches);
        return <button type="button" key={JSON.stringify([sourceRecordId, test])} aria-pressed={checked}
          className="rounded-full border bg-background px-3 py-1.5 text-xs font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          onClick={() => {
            setEdited(true);
            onChange(checked ? selected.filter((item) => !matches(item)) : [...selected, { test, sourceRecordId }]);
          }}>
          {checked && "✓ "}{test} · {new Date(visitDate).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "UTC" })}
        </button>;
      })}
    </div>
  </fieldset>;
}
