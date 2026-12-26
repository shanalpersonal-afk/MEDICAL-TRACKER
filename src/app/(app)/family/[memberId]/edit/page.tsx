"use client";

import { use, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AppHeader } from "@/components/layout/app-header";
import { LoadingSpinner } from "@/components/common/loading-spinner";
import { RELATION_LABELS } from "@/constants/config";
import { useMember, useMembers } from "@/hooks/use-members";
import { memberSchema, normalizeDateToYyyyMmDd } from "@/lib/utils/validators";
import { readMedicalBaseline } from "@/app/api/members/medical-baseline";
import { useAccessibleMember, type AccessibleMember } from "../../use-member-access";
import { useBaselineEditor } from "../medical-baseline";

export default function EditMemberPage({
  params,
}: {
  params: Promise<{ memberId: string }>;
}) {
  const { memberId } = use(params);
  const access = useAccessibleMember(memberId);
  const member = access.data?.member;

  if (access.loading) {
    return (
      <div>
        <AppHeader title="Loading..." showBack />
        <LoadingSpinner className="py-12" />
      </div>
    );
  }

  if (!member || (member.accessRole !== "OWNER" && member.accessRole !== "EDITOR")) {
    return (
      <div>
        <AppHeader title="Not Found" showBack />
        <p className="text-center text-muted-foreground py-12">
          You do not have permission to edit this profile.
        </p>
      </div>
    );
  }

  return (
    <div>
      <AppHeader title={`Edit ${member.name}`} showBack />
      <EditProfile key={member.id} member={member} />
    </div>
  );
}

const control = "block w-full rounded-lg border bg-background px-3 py-2 text-sm font-normal";

function EditProfile({ member }: { member: AccessibleMember }) {
  const router = useRouter();
  const { member: localMember } = useMember(member.id);
  const { updateMember } = useMembers();
  const [saving, setSaving] = useState(false);
  const baseline = readMedicalBaseline(member);
  const editor = useBaselineEditor(baseline);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const changes = editor.changes();
    const profile = memberSchema.safeParse({
      ...fields,
      relation: member.selfUserId ? "self" : fields.relation,
      blood_group: fields.blood_group || undefined,
      gender: fields.gender || undefined,
      avatar_url: member.avatar_url || "",
      allergies: changes.allergies ?? baseline.allergies,
      chronic_conditions: changes.chronicConditions ?? baseline.chronicConditions,
    });
    if (!profile.success) {
      toast.error(profile.error.issues[0].message);
      return;
    }

    setSaving(true);
    try {
      const response = await fetch(`/api/members/${encodeURIComponent(member.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...profile.data,
          date_of_birth: normalizeDateToYyyyMmDd(profile.data.date_of_birth ?? ""),
          baseline: changes,
        }),
      });
      if (!response.ok) throw new Error("Couldn't update profile.");
      // Use the saved lists so an unchanged field cannot restore an older local value.
      if (member.accessRole === "OWNER" && localMember?.user_id === member.user_id) {
        const { baseline: saved } = await response.json();
        await updateMember(member.id, {
          ...profile.data,
          allergies: saved.allergies,
          chronic_conditions: saved.chronicConditions,
        }).catch(() => {
          toast.warning("Profile saved. Refresh to update the local copy.");
        });
      }
      toast.success("Profile updated!");
      router.back();
    } catch {
      toast.error("Failed to update profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="p-4">
      <fieldset disabled={saving} className="space-y-5">
        <label className="block space-y-1 text-sm font-semibold">
          Name
          <input className={control} name="name" required defaultValue={member.name} />
        </label>
        {!member.selfUserId && (
          <label className="block space-y-1 text-sm font-semibold">
            Relationship
            <select className={control} name="relation" defaultValue={member.relation}>
              {Object.entries(RELATION_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        )}
        <label className="block space-y-1 text-sm font-semibold">
          Date of birth
          <input
            className={control}
            type="date"
            name="date_of_birth"
            defaultValue={normalizeDateToYyyyMmDd(member.date_of_birth ?? "")}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-sm font-semibold">
            Blood group
            <select className={control} name="blood_group" defaultValue={member.blood_group || ""}>
              <option value="">Select</option>
              {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map(group => (
                <option key={group}>{group}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm font-semibold">
            Gender
            <select className={control} name="gender" defaultValue={member.gender || ""}>
              <option value="">Select</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
            </select>
          </label>
        </div>
        {editor.fields}
        <label className="block space-y-1 text-sm font-semibold">
          Emergency contact name
          <input className={control} name="emergency_contact_name" defaultValue={member.emergency_contact_name || ""} />
        </label>
        <label className="block space-y-1 text-sm font-semibold">
          Emergency contact phone
          <input className={control} type="tel" name="emergency_contact_phone" defaultValue={member.emergency_contact_phone || ""} />
        </label>
        <button type="submit" className="w-full rounded-xl bg-primary py-3 font-semibold text-primary-foreground disabled:opacity-60">
          {saving ? "Updating…" : "Update"}
        </button>
      </fieldset>
    </form>
  );
}
