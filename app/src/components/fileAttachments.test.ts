import { describe, expect, it } from "vitest";
import { fileForm, isFileReference, sizeText, uploadName, withFiles } from "./fileAttachments";

describe("uploadName", () => {
  it.each([
    ["Report 2026.pdf", "Report-2026.pdf"],
    ["Übersicht déjà vu.md", "Ubersicht-deja-vu.md"],
    ["報告.pdf", "attachment.pdf"],
    ["../../etc/passwd", "etc-passwd"],
    ["C:\\notes\\a.txt", "C-notes-a.txt"],
    ["backup.tar.gz", "backup.tar.gz"],
    [".env", "attachment.env"],
    ["notes", "notes"],
    ["notes.", "notes"],
    ['a"\r\nX: y.txt', "a-X-y.txt"],
    ["", "attachment"],
    [`${"x".repeat(300)}.pdf`, `${"x".repeat(100)}.pdf`],
  ])("turns %j into %j", (name, expected) => {
    expect(uploadName(name)).toBe(expected);
  });
});

it("sends a file that a server can read as a form", async () => {
  const content = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
  const headers = { "Content-Type": "multipart/form-data; boundary=b0undary" };
  const body = fileForm("Report-2026.pdf", content, "b0undary");
  const form = await new Response(body as BodyInit, { headers }).formData();
  const parts = [...(form as unknown as Iterable<[string, File]>)];
  expect(parts.map(([name]) => name)).toEqual(["file"]);
  const file = parts[0][1];
  expect(file.name).toBe("Report-2026.pdf");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(content);
});

it("takes only a reference to a file into a message", () => {
  expect(isFileReference("@file:`C:\\Users\\a b\\attachments\\Report.pdf`")).toBe(true);
  for (const value of [undefined, "", "@file:", "/clear", "@url:x", "@file:a\n/clear"])
    expect(isFileReference(value)).toBe(false);
});

it("adds references after what is typed", () => {
  expect(withFiles("", ["@file:a.pdf"])).toBe("@file:a.pdf ");
  expect(withFiles("Compare these: ", ["@file:a.pdf", "@file:b.pdf"])).toBe(
    "Compare these:\n@file:a.pdf\n@file:b.pdf ",
  );
  expect(withFiles("As it is ", [])).toBe("As it is ");
});

it("says how large a file is", () => {
  expect([900, 2048, 2_411_724].map(sizeText)).toEqual(["900 bytes", "2 KB", "2.3 MB"]);
});
