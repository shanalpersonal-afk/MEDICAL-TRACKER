import { createUploadthing, type FileRouter } from "uploadthing/next";
import { UploadThingError } from "uploadthing/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { createMedicalFileReceipt } from "./medical-file";

const upload = createUploadthing();

export const medicalFileRouter = {
  medicalReport: upload({
    // Use the free plan's default public-read ACL without requesting an ACL override.
    pdf: { maxFileSize: "16MB", maxFileCount: 1, minFileCount: 0 },
    image: { maxFileSize: "8MB", maxFileCount: 1, minFileCount: 0 },
  }, { awaitServerData: true })
    .input(z.object({ memberId: z.string().min(1), recordId: z.string().min(1) }))
    // UploadThing auth middleware checks the signed-in user's member access.
    .middleware(async ({ input, files }) => {
      const user = await getAuthenticatedUser();
      if (!user) throw new UploadThingError({ code: "FORBIDDEN", message: "Sign in to upload a report." });
      const role = await getMemberAccessRole(user.id, user.email, input.memberId);
      if (!canWriteMember(role)) throw new UploadThingError({ code: "FORBIDDEN", message: "You cannot upload for this member." });
      if (files.length !== 1) throw new UploadThingError({ code: "BAD_REQUEST", message: "Choose one report file." });
      return { userId: user.id, ...input };
    })
    .onUploadComplete(({ metadata, file }) => createMedicalFileReceipt({
      fileUrl: file.ufsUrl,
      fileKey: file.key,
      fileName: file.name,
      fileMimeType: file.type,
    }, metadata)),
} satisfies FileRouter;

export type MedicalFileRouter = typeof medicalFileRouter;
