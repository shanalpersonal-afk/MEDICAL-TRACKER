"use client";

import { generateReactHelpers } from "@uploadthing/react";
import type { MedicalFileRouter } from "@/app/api/uploadthing/core";
import type { UploadedMedicalFile } from "@/app/api/uploadthing/medical-file";

const { uploadFiles } = generateReactHelpers<MedicalFileRouter>();

export function validateMedicalFile(file: File) {
  const isPdf = file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name));
  const isImage = file.type.startsWith("image/") || (!file.type && /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i.test(file.name));
  if (!isPdf && !isImage) throw new Error("Choose a PDF or image file.");
  if (!file.size) throw new Error("This file is empty.");
  if (file.size > (isPdf ? 16 : 8) * 1024 * 1024) {
    throw new Error(isPdf ? "PDFs must be 16 MB or smaller." : "Images must be 8 MB or smaller.");
  }
}

export async function uploadOriginalMedicalFile(file: File, memberId: string, recordId: string): Promise<UploadedMedicalFile> {
  validateMedicalFile(file);
  try {
    // Pass the original File so UploadThing can build its signed multipart upload with the correct headers.
    const [uploaded] = await uploadFiles("medicalReport", { files: [file], input: { memberId, recordId } });
    if (!uploaded?.serverData) throw new Error("Upload completed without a file receipt. Please retry.");
    return uploaded.serverData;
  } catch (error) {
    const message = error instanceof Error ? error.message.trim() : "";
    // The SDK can include the ingest response in data even when its message only contains the HTTP status.
    const data = typeof error === "object" && error !== null && "data" in error ? error.data : undefined;
    let detail = typeof data === "string" ? data : "";
    if (data && typeof data === "object") {
      if ("error" in data && typeof data.error === "string") detail = data.error;
      else if ("message" in data && typeof data.message === "string") detail = data.message;
    }
    if (typeof error === "string") detail = error;
    const reason = [...new Set([message, detail.trim()].filter(Boolean))].join(" — ");
    throw new Error(reason ? `UploadThing upload failed. ${reason}` : "UploadThing upload failed. Please retry.");
  }
}

export function compressDataUrl(
  dataUrl: string,
  maxDimension: number,
  quality: number
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        const ratio = Math.min(maxDimension / width, maxDimension / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) { resolve(dataUrl); return; }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
