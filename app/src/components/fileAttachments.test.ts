import { describe, expect, it } from "vitest";
import {
  MAX_FILE_ATTACHMENT_BYTES,
  classifyFileAttachment,
  validateFileAttachment,
} from "./fileAttachments";

describe("fileAttachments", () => {
  it("exposes a 25 MiB attachment limit", () => {
    expect(MAX_FILE_ATTACHMENT_BYTES).toBe(25 * 1024 * 1024);
  });

  describe("classifyFileAttachment", () => {
    it("classifies PDFs by extension or MIME type", () => {
      expect(classifyFileAttachment("Report.PDF")).toEqual({
        kind: "pdf",
        mime: "application/pdf",
        safeName: "Report.PDF",
      });
      expect(classifyFileAttachment("document", "application/pdf; charset=binary")).toEqual({
        kind: "pdf",
        mime: "application/pdf",
        safeName: "document",
      });
      expect(classifyFileAttachment("scan.bin", "application/x-pdf")).toEqual({
        kind: "pdf",
        mime: "application/pdf",
        safeName: "scan.bin",
      });
    });

    it("classifies non-PDF files and falls back to extension or octet-stream", () => {
      expect(classifyFileAttachment("notes.txt", "Text/Plain; charset=utf-8")).toEqual({
        kind: "file",
        mime: "text/plain",
        safeName: "notes.txt",
      });
      expect(classifyFileAttachment("data.json")).toEqual({
        kind: "file",
        mime: "application/json",
        safeName: "data.json",
      });
      expect(classifyFileAttachment("archive.custom", null)).toEqual({
        kind: "file",
        mime: "application/octet-stream",
        safeName: "archive.custom",
      });
    });

    it("strips control characters and normalizes path separators out of filenames", () => {
      expect(classifyFileAttachment("dir/sub\\report\u0000\n\r\t.pdf")).toEqual({
        kind: "pdf",
        mime: "application/pdf",
        safeName: "dir_sub_report.pdf",
      });
      expect(classifyFileAttachment("  ../secret/notes\u007f.txt  ")).toEqual({
        kind: "file",
        mime: "text/plain",
        safeName: ".._secret_notes.txt",
      });
    });
  });

  describe("validateFileAttachment", () => {
    it("accepts valid PDF and generic files up to 25 MiB", () => {
      expect(validateFileAttachment("brief.pdf", MAX_FILE_ATTACHMENT_BYTES)).toEqual({
        ok: true,
        kind: "pdf",
        mime: "application/pdf",
        safeName: "brief.pdf",
      });
      expect(validateFileAttachment("empty.txt", 0, "text/plain")).toEqual({
        ok: true,
        kind: "file",
        mime: "text/plain",
        safeName: "empty.txt",
      });
    });

    it("rejects empty, whitespace, control-only, separator-only, and dot filenames", () => {
      for (const badName of ["", "   ", "\u0000\n\t", "///", "\\\\", ".", ".."]) {
        const result = validateFileAttachment(badName, 128);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error).toMatch(/name/i);
        }
      }
    });

    it("rejects oversize and invalid file sizes", () => {
      const oversize = validateFileAttachment("big.pdf", MAX_FILE_ATTACHMENT_BYTES + 1);
      expect(oversize.ok).toBe(false);
      if (!oversize.ok) {
        expect(oversize.error).toMatch(/25 MiB/i);
      }

      for (const badSize of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
        const result = validateFileAttachment("ok.txt", badSize);
        expect(result.ok).toBe(false);
      }
    });
  });
});
