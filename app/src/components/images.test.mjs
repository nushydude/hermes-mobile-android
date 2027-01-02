import { test } from "node:test";
import assert from "node:assert/strict";
import { extractImages, extractUserImages, isUnsavedImage, withoutImageBytes } from "./images.ts";
test("extracts projected refs and inline image parts without accepting external URLs", () => {
  assert.deepEqual(extractImages('Caption\n@image:"C:\\My Files\\a.png"'), {
    text: "Caption",
    images: ["C:\\My Files\\a.png"],
  });
  assert.deepEqual(
    extractImages([{ type: "image_url", image_url: { url: "data:image/png;base64,YWJj" } }]),
    { text: "", images: ["data:image/png;base64,YWJj"] },
  );
  assert.deepEqual(
    extractImages([{ type: "image_url", image_url: { url: "https://example.com/a.png" } }]),
    { text: "", images: [] },
  );
});

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=";
const path = `C:\\fixture\\cache\\documents\\native-inputs\\${"a".repeat(64)}\\shot [1].png`;
const secondPath = `/fixture/cache/documents/native-inputs/${"b".repeat(64)}/other.jpg`;
const marker = (path) => `[Image attached at: ${path}]`;

test("projects the flattened native-input suffix without exposing either path in Copy text", () => {
  assert.deepEqual(
    extractUserImages(
      `Caption\r\n[screenshot]\r\n\r\n${marker(path)}\r\n${marker(secondPath)}\r\n[screenshot]\r\n[screenshot]`,
    ),
    { text: "Caption\n[screenshot]", images: [null, null] },
  );
  assert.deepEqual(extractUserImages(`${marker(path)}\n[screenshot]`), {
    text: "",
    images: [null],
  });
});

test("preserves prose, malformed suffixes, and non-native or non-image paths as text", () => {
  for (const prose of [
    `Explain ${marker(path)} in this sentence.`,
    `Caption\n\n${marker(path)}`,
    `Caption\n\n${marker(path)}\n[screenshot]\nextra text`,
    `Caption\n\n${marker(path)}\n[screenshot]\n[screenshot]`,
    `${marker("C:/fixture/ordinary.png")}\n[screenshot]`,
    `${marker(secondPath.replace("other.jpg", "other.txt"))}\n[screenshot]`,
    `${marker(secondPath.replace("/cache", "/../cache"))}\n[screenshot]`,
    `${marker("https://example.test/image.png")}\n[screenshot]`,
  ]) {
    assert.deepEqual(extractUserImages(prose), { text: prose, images: [] });
  }
});

test("reuses supplied image bytes once and never returns a fetchable user path", () => {
  const inline = { type: "image_url", image_url: { url: png } };
  const ref = { type: "image", path };
  assert.deepEqual(
    extractUserImages([
      { type: "text", text: `Caption\n\n${marker(path)}\n[screenshot]` },
      ref,
      inline,
    ]),
    { text: "Caption", images: [png] },
  );
  assert.deepEqual(
    extractUserImages([{ type: "text", text: `Caption\n\n${marker(path)}` }, inline]),
    { text: "Caption", images: [png] },
  );
  assert.deepEqual(extractUserImages([ref, inline, ref]), {
    text: "",
    images: [null, png, null],
  });
  assert.deepEqual(extractUserImages(`Caption\n@image:"${path}"`), {
    text: "Caption",
    images: [null],
  });
  assert.deepEqual(extractUserImages([inline, inline]), { text: "", images: [png, png] });
});

test("keeps unavailable images in their original positions in a complete legacy sequence", () => {
  const text = `Caption\n\n${marker(path)}\n${marker(secondPath)}\n[screenshot]\n[screenshot]`;
  const inline = { type: "image_url", image_url: { url: png } };
  assert.deepEqual(extractUserImages([{ type: "image", path }, inline, text]), {
    text: "Caption",
    images: [null, png],
  });
  assert.deepEqual(extractUserImages([inline, { type: "image", path: secondPath }, text]), {
    text: "Caption",
    images: [png, null],
  });
  assert.deepEqual(extractUserImages([inline, text]), {
    text: "Caption",
    images: [null, null],
  });
});

test("a saved message keeps each image's place and the text around it, but not the bytes", () => {
  const saved = withoutImageBytes(`Before ${png} and ${png.replace("png", "heic")}, after`);
  assert.ok(!saved.includes("iVBOR"));
  assert.match(saved, /^Before data:image\/png;base64,\w+ and data:image\/heic;base64,\w+, after$/);
  assert.equal(withoutImageBytes(saved), saved);
  const plain = "No image here, only data:text/plain;base64,YWJj";
  assert.equal(withoutImageBytes(plain), plain);

  // The label takes the place of the image, also in a message that names the file on the PC.
  const restored = extractUserImages([
    { type: "text", text: `Caption\n\n${marker(path)}\n[screenshot]` },
    { type: "image_url", image_url: { url: withoutImageBytes(png) } },
  ]);
  assert.equal(restored.text, "Caption");
  assert.deepEqual(restored.images.map(isUnsavedImage), [true]);
  assert.equal(isUnsavedImage(png), false);
});
