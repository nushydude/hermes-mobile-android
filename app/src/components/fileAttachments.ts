/** Hermes takes no more in one file. */
export const MAX_FILE_BYTES = 16 * 1024 * 1024;

/** A file of the phone, for a chat. */
export interface PhoneFile {
  name: string;
  size: number;
  bytes: () => Promise<Uint8Array>;
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The name for a file on the PC. Hermes keeps only these characters, and puts a dash in place of
 * others, so an accent would cost its letter.
 */
export function uploadName(name: string): string {
  const plain = name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-");
  const [, stem, ending] = /^(.*?)(\.[A-Za-z0-9]{1,10})?$/.exec(plain)!;
  return (stem.slice(0, 100).replace(/^[.-]+|[.-]+$/g, "") || "attachment") + (ending ?? "");
}

/** The body of a form with one file. The `name` must come from `uploadName`. */
export function fileForm(name: string, content: Uint8Array, boundary: string): Uint8Array {
  const encoder = new TextEncoder();
  const head = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + content.length + tail.length);
  body.set(head);
  body.set(content, head.length);
  body.set(tail, head.length + content.length);
  return body;
}

/** How Hermes names an attached file in a message. */
export const isFileReference = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 8192 && /^@file:[^\p{Cc}]+$/u.test(value);

/** Puts references to files on lines of their own after a text. The space ends the last one. */
export const withFiles = (text: string, references: string[]): string =>
  references.length ? [text.trimEnd(), ...references].filter(Boolean).join("\n") + " " : text;
