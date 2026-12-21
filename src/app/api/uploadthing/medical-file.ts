import { createHmac, timingSafeEqual } from "node:crypto";
import { UTApi } from "uploadthing/server";
import { z } from "zod";

export const uploadedMedicalFileSchema = z.object({
  fileUrl: z.url(),
  fileKey: z.string().min(1),
  fileName: z.string().min(1),
  fileMimeType: z.string().min(1),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});

export type UploadedMedicalFile = z.infer<typeof uploadedMedicalFileSchema>;
type MedicalFileFields = Omit<UploadedMedicalFile, "signature">;
type MedicalFileOwner = { userId: string; memberId: string; recordId: string };

// Bind the storage callback to the authenticated uploader and intended record.
function signMedicalFile(file: MedicalFileFields, owner: MedicalFileOwner) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is required for medical file uploads.");
  return createHmac("sha256", secret)
    .update(JSON.stringify([owner.userId, owner.memberId, owner.recordId, file.fileUrl, file.fileKey, file.fileName, file.fileMimeType]))
    .digest("hex");
}

export function createMedicalFileReceipt(file: MedicalFileFields, owner: MedicalFileOwner): UploadedMedicalFile {
  return { ...file, signature: signMedicalFile(file, owner) };
}

export function verifyMedicalFileReceipt(receipt: UploadedMedicalFile, owner: MedicalFileOwner): MedicalFileFields | null {
  const { signature, ...file } = receipt;
  const expected = signMedicalFile(file, owner);
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex")) ? file : null;
}

export async function deleteMedicalFiles(fileKeys: string | string[]) {
  const result = await new UTApi().deleteFiles(fileKeys);
  if (!result.success) throw new Error("Couldn't delete the original file from storage.");
}

export async function getMedicalFileViewUrl(fileKey: string) {
  const { ufsUrl } = await new UTApi().generateSignedURL(fileKey, { expiresIn: "5 minutes" });
  return ufsUrl;
}
