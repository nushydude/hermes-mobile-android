export const MAX_FILE_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export type FileAttachmentKind = "pdf" | "file";

export type ClassifiedFileAttachment = {
  kind: FileAttachmentKind;
  mime: string;
  safeName: string;
};

export type FileAttachmentValidation =
  ({ ok: true } & ClassifiedFileAttachment) | { ok: false; error: string };

const EXTENSION_MIME_MAP: Record<string, string> = {
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  csv: "text/csv",
  xml: "application/xml",
  yaml: "application/x-yaml",
  yml: "application/x-yaml",
  html: "text/html",
  htm: "text/html",
  zip: "application/zip",
};

function sanitizeFilename(name: string): string {
  const withoutControls = name.replace(/[\u0000-\u001f\u007f]+/g, "");
  if (!withoutControls.replace(/[/\\\s]+/g, "")) {
    return "";
  }
  const normalized = withoutControls.replace(/[/\\]+/g, "_").trim();
  if (!normalized || normalized === "." || normalized === "..") {
    return "";
  }
  return normalized;
}

function normalizeMime(mime?: string | null): string {
  if (typeof mime !== "string") return "";
  const cleaned = mime.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
  if (!cleaned) return "";
  return cleaned.split(";")[0].trim().toLowerCase();
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "";
  return filename.slice(dot + 1).toLowerCase();
}

export function classifyFileAttachment(
  name: string,
  mime?: string | null,
): ClassifiedFileAttachment {
  const safeName = sanitizeFilename(name);
  const normalizedMime = normalizeMime(mime);
  const ext = extensionOf(safeName);

  if (
    normalizedMime === "application/pdf" ||
    normalizedMime === "application/x-pdf" ||
    ext === "pdf"
  ) {
    return {
      kind: "pdf",
      mime: "application/pdf",
      safeName,
    };
  }

  const resolvedMime = normalizedMime || EXTENSION_MIME_MAP[ext] || "application/octet-stream";

  return {
    kind: "file",
    mime: resolvedMime,
    safeName,
  };
}

export function validateFileAttachment(
  name: string,
  sizeBytes: number,
  mime?: string | null,
): FileAttachmentValidation {
  const classified = classifyFileAttachment(name, mime);
  if (!classified.safeName) {
    return { ok: false, error: "File name is required." };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    return { ok: false, error: "Invalid file size." };
  }
  if (sizeBytes > MAX_FILE_ATTACHMENT_BYTES) {
    return { ok: false, error: "File exceeds the 25 MiB attachment limit." };
  }
  return {
    ok: true,
    ...classified,
  };
}
