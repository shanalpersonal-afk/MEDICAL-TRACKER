import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";
import { getMemberQuotaStatus } from "@/lib/ai/quota";

const TABLE_MODELS = {
  members: "member",
  health_records: "healthRecord",
  medicines: "medicine",
  reminders: "reminder",
  reminder_logs: "reminderLog",
  share_links: "shareLink",
  health_metrics: "healthMetric",
  incidents: "incident",
  care_home_shares: "careHomeShare",
} as const;

type SyncTable = keyof typeof TABLE_MODELS;
const ALLOWED_TABLES = Object.keys(TABLE_MODELS) as SyncTable[];
type SyncRow = Record<string, unknown> & { id: string };

// Each allowed model supports the same scalar-row sync operations.
// Prisma validates the model-specific fields at this boundary.
interface SyncModel {
  findUnique(args: { where: { id: string } }): Promise<SyncRow | null>;
  findMany(args: { where: Record<string, unknown>; orderBy: { updated_at: "asc" }; take: number }): Promise<SyncRow[]>;
  create(args: { data: SyncRow }): Promise<SyncRow>;
  update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<SyncRow>;
}

function getSyncModel(db: Prisma.TransactionClient, table: SyncTable): SyncModel {
  return db[TABLE_MODELS[table]] as unknown as SyncModel;
}

// A user's own profiles and shared non-self profiles are visible.
function visibleMembers(userId: string): Prisma.MemberWhereInput {
  return {
    OR: [
      { user_id: userId },
      {
        relation: { not: "self" },
        user: { family_members: { some: { family: { members: { some: { user_id: userId } } } } } },
      },
    ],
  };
}

class PermanentSyncError extends Error {}
const PERMANENT_PRISMA_CODES = new Set(["P2000", "P2002", "P2003", "P2004", "P2005", "P2006", "P2011", "P2012", "P2013", "P2014", "P2025"]);

const ALLOWED_FIELDS: Record<string, Set<string>> = {
  members: new Set(["id", "name", "relation", "date_of_birth", "blood_group", "gender", "allergies", "chronic_conditions", "emergency_contact_name", "emergency_contact_phone", "avatar_url", "abha_number", "abha_address", "is_deleted", "created_at", "updated_at", "is_resident", "room_no", "admission_date", "discharged_at", "discharge_reason"]),
  health_records: new Set(["id", "member_id", "type", "title", "doctor_name", "hospital_name", "visit_date", "diagnosis", "notes", "image_urls", "raw_ocr_text", "ai_extracted", "tags", "is_deleted", "created_at", "updated_at"]),
  medicines: new Set(["id", "record_id", "member_id", "name", "dosage", "frequency", "duration", "before_food", "start_date", "end_date", "is_active", "is_deleted", "created_at", "updated_at"]),
  reminders: new Set(["id", "medicine_id", "member_id", "medicine_name", "member_name", "dosage", "before_food", "time", "days", "is_active", "is_deleted", "created_at", "updated_at"]),
  reminder_logs: new Set(["id", "reminder_id", "scheduled_at", "status", "acted_at", "is_deleted", "created_at", "updated_at"]),
  share_links: new Set(["id", "member_id", "created_by", "token", "record_ids", "expires_at", "is_active", "is_deleted", "created_at", "updated_at"]),
  health_metrics: new Set(["id", "member_id", "type", "value", "recorded_at", "notes", "is_deleted", "created_at", "updated_at"]),
  incidents: new Set(["id", "member_id", "type", "occurred_at", "notes", "action_taken", "caretaker_id", "is_deleted", "created_at", "updated_at"]),
  care_home_shares: new Set(["id", "member_id", "token", "authorized_phone", "expires_at", "revoked_at", "last_accessed_at", "created_by", "is_deleted", "created_at", "updated_at"]),
};

function sanitizeItem(table: string, item: Record<string, unknown>): Record<string, unknown> {
  const allowed = ALLOWED_FIELDS[table];
  if (!allowed) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) {
    if (allowed.has(key)) clean[key] = value;
  }
  return clean;
}


// Verify both the existing row and its incoming parent before changing data.
async function writeSyncRow(
  tx: Prisma.TransactionClient,
  table: SyncTable,
  item: SyncRow,
  userId: string,
  memberLimit: number,
) {
  const model = getSyncModel(tx, table);
  const existing = await model.findUnique({ where: { id: item.id } });
  const data = sanitizeItem(table, item) as SyncRow;
  data.id = item.id;
  const scope = visibleMembers(userId);

  async function requireVisibleMember(memberId: unknown) {
    if (typeof memberId !== "string" || !await tx.member.findFirst({
      where: { AND: [scope, { id: memberId }] }, select: { id: true },
    })) throw new PermanentSyncError("unauthorized");
  }

  async function requireVisibleReminder(reminderId: unknown) {
    if (typeof reminderId !== "string" || !await tx.reminder.findFirst({
      where: { id: reminderId, member: scope }, select: { id: true },
    })) throw new PermanentSyncError("unauthorized");
  }

  if (table === "members") {
    if (existing) {
      await requireVisibleMember(existing.id);
      // Peers may edit shared profiles, but cannot turn them into private profiles.
      if (existing.user_id !== userId && data.relation === "self") {
        throw new PermanentSyncError("forbidden");
      }
    }
    data.user_id = existing?.user_id ?? userId;
    if ((!existing || existing.is_deleted === true) && data.is_deleted !== true && data.user_id === userId) {
      const count = await tx.member.count({ where: { user_id: userId, is_deleted: false } });
      if (count >= memberLimit) throw new PermanentSyncError("MEMBER_CAP_EXCEEDED");
    }
  } else if (table === "reminder_logs") {
    if (existing) await requireVisibleReminder(existing.reminder_id);
    await requireVisibleReminder(data.reminder_id ?? existing?.reminder_id);
  } else {
    if (existing) await requireVisibleMember(existing.member_id);
    const memberId = data.member_id ?? existing?.member_id;
    await requireVisibleMember(memberId);

    // A medicine must reference a record belonging to the same member.
    if (table === "medicines") {
      const recordId = data.record_id ?? existing?.record_id;
      if (typeof recordId !== "string" || typeof memberId !== "string" ||
          !await tx.healthRecord.findFirst({ where: { id: recordId, member_id: memberId }, select: { id: true } })) {
        throw new PermanentSyncError("unauthorized record");
      }
    }
    if (table === "share_links" || table === "care_home_shares") {
      data.created_by = existing?.created_by ?? userId;
    }
    if (table === "incidents") {
      data.caretaker_id = existing?.caretaker_id ?? userId;
    }
  }

  // Prisma distinguishes database NULL and JSON null.
  if (table === "health_records" && data.ai_extracted === null) data.ai_extracted = Prisma.DbNull;
  if (table === "health_metrics" && data.value === null) data.value = Prisma.JsonNull;

  if (existing) {
    const { id, ...changes } = data;
    await model.update({ where: { id }, data: changes });
  } else {
    await model.create({ data });
  }
}

// Push rows in dependency order, allowing valid rows to succeed independently.
export async function POST(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await request.json();
    const tablesPayload: Record<string, unknown> = body.tables && typeof body.tables === "object" ? body.tables : {};
    if (body.table && body.items) tablesPayload[body.table] = body.items;
    const results = {
      pushed: 0,
      errors: [] as string[],
      failedIds: [] as string[],
      permanentFailedIds: [] as string[],
    };

    const quota = await getMemberQuotaStatus(user.userId).catch(() => null);
    const memberLimit = !quota || quota.unlimited ? Infinity : quota.limit;

    for (const table of ALLOWED_TABLES) {
      const items = tablesPayload[table];
      if (!Array.isArray(items)) continue;
      for (const item of items.slice(0, 100)) {
        if (!item || typeof item.id !== "string" || !item.id) {
          results.errors.push("Item missing valid id");
          continue;
        }
        try {
          // Serializable transactions prevent concurrent writes from bypassing ownership or quota checks.
          await prisma.$transaction(
            (tx) => writeSyncRow(tx, table, item, user.userId, memberLimit),
            { isolationLevel: "Serializable" },
          );
          results.pushed++;
        } catch (err) {
          const permanent = err instanceof PermanentSyncError ||
            err instanceof Prisma.PrismaClientValidationError ||
            (err instanceof Prisma.PrismaClientKnownRequestError && PERMANENT_PRISMA_CODES.has(err.code));
          const message = err instanceof PermanentSyncError ? err.message : permanent ? "invalid or conflicting row" : "sync failed";
          console.error(`Sync ${table}/${item.id}:`, err);
          results.errors.push(`${item.id}: ${message}`);
          results.failedIds.push(item.id);
          if (permanent) results.permanentFailedIds.push(item.id);
        }
      }
    }
    return NextResponse.json(results);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Sync push error:", message, err);
    return NextResponse.json({ error: "Sync push failed", detail: message }, { status: 500 });
  }
}

// Pull only rows belonging to visible members, including tombstones.
export async function GET(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { searchParams } = new URL(request.url);
    const tablesRaw = searchParams.get("tables");
    let sinceMap: Record<string, string> = {};
    if (tablesRaw) {
      try {
        const parsed = JSON.parse(tablesRaw);
        if (parsed && typeof parsed === "object") sinceMap = parsed;
      } catch { /* Ignore malformed table maps. */ }
    }
    const singleTable = searchParams.get("table");
    if (singleTable && !tablesRaw) sinceMap[singleTable] = searchParams.get("since") || "2000-01-01T00:00:00Z";

    const scope = visibleMembers(user.userId);
    const data: Record<string, unknown[]> = {};
    for (const table of ALLOWED_TABLES) {
      if (!Object.prototype.hasOwnProperty.call(sinceMap, table)) continue;
      const since = new Date(sinceMap[table]);
      if (Number.isNaN(since.getTime())) {
        data[table] = [];
        continue;
      }
      const ownership = table === "members" ? scope
        : table === "reminder_logs" ? { reminder: { member: scope } }
        : { member: scope };
      data[table] = await getSyncModel(prisma, table).findMany({
        where: { ...ownership, updated_at: { gt: since } },
        orderBy: { updated_at: "asc" },
        take: 500,
      });
    }
    return NextResponse.json({ data });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Sync pull error:", message, err);
    return NextResponse.json({ error: "Sync pull failed", detail: message }, { status: 500 });
  }
}
