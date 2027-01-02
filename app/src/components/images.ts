const UNSAVED = ";base64,bytesNotSavedOnThisPhone";

/** Leaves out the bytes of inline images, but keeps each image's place in the text. */
export function withoutImageBytes(text: string): string {
  return text.includes("data:image/")
    ? text.replace(/(data:image\/[a-z0-9.+-]+);base64,[a-z0-9+/=_-]+/gi, `$1${UNSAVED}`)
    : text;
}
export const isUnsavedImage = (uri: string) => uri.endsWith(UNSAVED);

export function extractImages(value: unknown): {
  text: string;
  images: string[];
} {
  const images: string[] = [];
  const parts: string[] = [];
  function addImage(value: unknown) {
    if (typeof value !== "string") return;
    if (
      /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(value) ||
      /^(?:[a-z]:[\\/]|\/)/i.test(value)
    )
      images.push(value);
  }
  function visit(part: unknown) {
    if (typeof part === "string") {
      const withoutData = part.replace(
        /data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+/gi,
        (match) => {
          addImage(match);
          return "";
        },
      );
      parts.push(
        withoutData.replace(
          /^@image:(?:`([^`\n]+)`|"([^"\n]+)"|'([^'\n]+)'|(\S+))\s*$/gm,
          (match, a, b, c, d) => {
            const path = a || b || c || d;
            const count = images.length;
            addImage(path);
            return images.length > count ? "" : match;
          },
        ),
      );
    } else if (Array.isArray(part)) part.forEach(visit);
    else if (part && typeof part === "object") {
      const item = part as Record<string, any>;
      if (["image_url", "input_image", "image"].includes(item.type))
        addImage(
          typeof item.image_url === "string" ? item.image_url : (item.image_url?.url ?? item.path),
        );
      else if (typeof item.text === "string") visit(item.text);
      else if (item.content != null) visit(item.content);
    }
  }
  visit(value);
  return { text: parts.join("\n").trim(), images };
}

const nativeInputImage =
  /^(?:[a-z]:\/|\/)(?:[^/\u0000-\u001f]+\/)*cache\/documents\/native-inputs\/[a-f0-9]{64}\/[^/\u0000-\u001f]+\.(?:png|jpe?g|gif|webp)$/i;
const legacyImageSuffix =
  /(?:^|\n\n)(\[Image attached at: [^\n]+\](?:\n\[Image attached at: [^\n]+\])*)((?:\n\[screenshot\])*)$/;
/** 16 MB of image as a data URL. The gateway has the same limit. */
export const maxImageDataLength =
  Math.ceil((16 * 1024 * 1024) / 3) * 4 + "data:image/jpeg;base64,".length;

export function extractUserImages(value: unknown): { text: string; images: (string | null)[] } {
  const extracted = extractImages(value);
  const text = extracted.text.replace(/\r\n/g, "\n");
  const suffix = legacyImageSuffix.exec(text);
  const paths = suffix
    ? Array.from(suffix[1].matchAll(/^\[Image attached at: (.+)\]$/gm), (match) =>
        match[1].replaceAll("\\", "/"),
      )
    : [];
  const legacy =
    suffix &&
    paths.length ===
      (suffix[2]
        ? suffix[2].split("\n").length - 1
        : extracted.images.filter((image) => /^data:image\//i.test(image)).length) &&
    paths.every(
      (path) =>
        nativeInputImage.test(path) && !path.split("/").some((part) => /^\.{1,2}$/.test(part)),
    );

  let sources: (string | null)[] = extracted.images;
  if (legacy) {
    const withoutRepeatedRefs = extracted.images.filter(
      (image) => /^data:image\//i.test(image) || !paths.includes(image.replaceAll("\\", "/")),
    );
    // A complete sequence can preserve the order of both available and unavailable images.
    // Without a complete sequence the transcript cannot say which slots hold the inline bytes.
    if (withoutRepeatedRefs.length === paths.length) sources = withoutRepeatedRefs;
    else if (sources.length !== paths.length) sources = paths.map(() => null);
  }

  return {
    text: legacy ? text.slice(0, suffix.index).trimEnd() : extracted.text,
    // Transcript paths (including @image refs) don't establish which session owns the file.
    images: sources.map((image) =>
      image && /^data:image\//i.test(image) && image.length <= maxImageDataLength ? image : null,
    ),
  };
}
