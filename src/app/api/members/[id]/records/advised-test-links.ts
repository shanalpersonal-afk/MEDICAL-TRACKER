import type { Prisma } from "@prisma/client";
import {
  isLinkableReport, readClinicalList, readStructuredData, readTestChecklist,
  recordDate, reportMatchScore, timelineCategory, type LinkedTest,
} from "./timeline";

const reportFields = {
  id: true, title: true, visit_date: true, created_at: true, type: true, tags: true,
  structuredData: true, fileUrl: true, fileName: true, fileKey: true, image_urls: true,
} satisfies Prisma.HealthRecordSelect;

type Report = Prisma.HealthRecordGetPayload<{ select: typeof reportFields }>;

function reportLink(report: Report): LinkedTest {
  return {
    linkedRecordId: report.id,
    linkedRecordTitle: report.title,
    linkedRecordDate: recordDate({ visit_date: report.visit_date, created_at: report.created_at.toISOString() }),
  };
}

// Lock each visit before merging changes from the checklist or a report upload.
async function updateVisitTests(
  tx: Prisma.TransactionClient,
  memberId: string,
  sourceRecordId: string,
  changes: { test: string; completed: boolean; link?: LinkedTest | null }[],
  pendingOnly = false,
) {
  const [visit] = await tx.$queryRaw<{ type: string; tags: string[]; structuredData: unknown }[]>`
    SELECT type, tags, "structuredData" FROM health_records
    WHERE id = ${sourceRecordId} AND member_id = ${memberId} AND is_deleted = false
    FOR UPDATE
  `;
  if (!visit || timelineCategory(visit) !== "Visits & Rx") return null;
  const data = readStructuredData(visit.structuredData);
  const advised = readClinicalList(data.testsAdvised);
  const { completedTests, linkedTests } = readTestChecklist(data);
  const completed = new Set(completedTests);
  let updated = 0;
  let alreadyLinked = 0;
  for (const { test, completed: done, link } of changes) {
    if (!advised.includes(test)) continue;
    if (pendingOnly && completed.has(test)) {
      if (link && linkedTests[test]?.linkedRecordId === link.linkedRecordId) alreadyLinked++;
      continue;
    }
    if (done) completed.add(test);
    else completed.delete(test);
    if (link) linkedTests[test] = link;
    else if (!done || link === null) delete linkedTests[test];
    updated++;
  }
  if (!updated && !alreadyLinked) return null;
  const checklist = { completedTests: [...completed], linkedTests };
  if (updated) await tx.healthRecord.update({
    where: { id: sourceRecordId, member_id: memberId, is_deleted: false },
    data: { structuredData: { ...data, ...checklist } as Prisma.InputJsonObject },
  });
  return { ...checklist, linkedCount: updated + alreadyLinked };
}

export async function saveAdvisedTest(
  tx: Prisma.TransactionClient,
  memberId: string,
  sourceRecordId: string,
  change: { test: string; completed?: boolean; linkedRecordId?: string | null },
) {
  const { test, linkedRecordId } = change;
  let link: LinkedTest | null | undefined = linkedRecordId === null ? null : undefined;
  if (linkedRecordId) {
    const report = await tx.healthRecord.findFirst({
      where: { id: linkedRecordId, member_id: memberId, is_deleted: false },
      select: reportFields,
    });
    if (!report || !isLinkableReport(report)) return null;
    link = reportLink(report);
  }
  return updateVisitTests(tx, memberId, sourceRecordId, [{ test, completed: change.completed ?? !!link, link }]);
}

// Use real saved IDs, including same-day updates. Prefer the matching section of a combined upload.
export async function linkUploadedReportTests(
  tx: Prisma.TransactionClient,
  memberId: string,
  recordIds: string[],
  selections: { sourceRecordId: string; test: string }[],
  fileKey?: string | null,
) {
  if (!selections.length || !recordIds.length) return 0;
  const reports = await tx.healthRecord.findMany({
    where: { id: { in: recordIds }, member_id: memberId, is_deleted: false },
    select: reportFields,
  });
  const candidates = recordIds.map((id) => reports.find((report) => report.id === id))
    .filter((report): report is Report => !!report && isLinkableReport(report));
  const uploaded = candidates.filter((report) => fileKey && report.fileKey === fileKey);
  const targets = uploaded.length ? uploaded : candidates;
  if (!targets.length) return 0;
  const changes = new Map<string, { test: string; completed: boolean; link: LinkedTest }[]>();
  for (const { sourceRecordId, test } of selections) {
    const tests = changes.get(sourceRecordId) ?? [];
    if (tests.some((item) => item.test === test)) continue;
    const best = targets.reduce((first, next) => reportMatchScore(test, next) > reportMatchScore(test, first) ? next : first);
    tests.push({ test, completed: true, link: reportLink(best) });
    changes.set(sourceRecordId, tests);
  }
  let linkedCount = 0;
  for (const sourceRecordId of [...changes.keys()].sort()) {
    const saved = await updateVisitTests(tx, memberId, sourceRecordId, changes.get(sourceRecordId)!, true);
    linkedCount += saved?.linkedCount ?? 0;
  }
  return linkedCount;
}
