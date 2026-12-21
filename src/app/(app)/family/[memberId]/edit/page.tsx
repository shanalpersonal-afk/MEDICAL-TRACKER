"use client";

import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { AppHeader } from "@/components/layout/app-header";
import { MemberForm } from "@/components/family/member-form";
import { LoadingSpinner } from "@/components/common/loading-spinner";
import { useMember, useMembers } from "@/hooks/use-members";
import type { MemberFormData } from "@/lib/utils/validators";
import { toast } from "sonner";
import { useAccessibleMember } from "../../use-member-access";

export default function EditMemberPage({
  params,
}: {
  params: Promise<{ memberId: string }>;
}) {
  const { memberId } = use(params);
  const router = useRouter();
  const { member: localMember, isLoading } = useMember(memberId);
  const access = useAccessibleMember(memberId);
  const member = access.data?.member;
  const { updateMember } = useMembers();
  const [saving, setSaving] = useState(false);

  if (isLoading || access.loading) {
    return (
      <div>
        <AppHeader title="Loading..." showBack />
        <LoadingSpinner className="py-12" />
      </div>
    );
  }

  if (!member || member.accessRole === "VIEWER") {
    return (
      <div>
        <AppHeader title="Not Found" showBack />
        <p className="text-center text-muted-foreground py-12">
          You do not have permission to edit this profile.
        </p>
      </div>
    );
  }

  const handleSubmit = async (data: MemberFormData) => {
    setSaving(true);
    try {
      const profileData = member.selfUserId ? { ...data, relation: "self" as const } : data;
      if (member.accessRole === "OWNER" && localMember?.user_id === member.user_id) {
        await updateMember(memberId, profileData);
      } else {
        const response = await fetch(`/api/members/${encodeURIComponent(memberId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(profileData),
        });
        if (!response.ok) throw new Error("Couldn't update profile.");
      }
      toast.success("Profile updated!");
      router.back();
    } catch {
      toast.error("Failed to update profile.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <AppHeader title={`Edit ${member.name}`} showBack />
      <div className="p-4">
        <MemberForm
          onSubmit={handleSubmit}
          loading={saving}
          submitLabel="Update"
          hideRelation={!!member.selfUserId}
          defaultValues={{
            name: member.name,
            relation: member.selfUserId ? "self" : member.relation,
            date_of_birth: member.date_of_birth || "",
            blood_group: (member.blood_group || undefined) as "A+" | "A-" | "B+" | "B-" | "AB+" | "AB-" | "O+" | "O-" | undefined,
            gender: (member.gender || undefined) as "male" | "female" | "other" | undefined,
            allergies: member.allergies,
            chronic_conditions: member.chronic_conditions,
            emergency_contact_name: member.emergency_contact_name || "",
            emergency_contact_phone: member.emergency_contact_phone || "",
            avatar_url: member.avatar_url || "",
          }}
        />
      </div>
    </div>
  );
}
