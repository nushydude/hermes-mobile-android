import { describe, expect, it, vi } from "vitest";
import MarkdownIt from "markdown-it";
import {
  MAX_MARKDOWN_DATA_IMAGE_LENGTH,
  SAFE_MARKDOWN_IMAGE_HANDLERS,
  classifyMarkdownImageSource,
  createMarkdownImageRule,
  describeMarkdownImagePlaceholder,
  shouldRenderMarkdownImage,
} from "./markdownImagePolicy";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=";

type ExtractedAstImage = {
  key: string;
  src: string;
  alt: string;
  insideBlockquote: boolean;
};

type ExtractedAstLink = {
  href: string;
  insideBlockquote: boolean;
};

function parseMarkdownImagesAndLinks(markdown: string): {
  images: ExtractedAstImage[];
  links: ExtractedAstLink[];
  hasBlockquote: boolean;
} {
  const md = new MarkdownIt({ linkify: true });
  const tokens = md.parse(markdown, {});
  const images: ExtractedAstImage[] = [];
  const links: ExtractedAstLink[] = [];
  let blockquoteDepth = 0;
  let hasBlockquote = false;
  let seq = 0;

  for (const token of tokens) {
    if (token.type === "blockquote_open") {
      blockquoteDepth += 1;
      hasBlockquote = true;
    } else if (token.type === "blockquote_close") {
      blockquoteDepth = Math.max(0, blockquoteDepth - 1);
    } else if (token.type === "inline" && token.children) {
      for (const child of token.children) {
        if (child.type === "image") {
          const src = String(child.attrGet("src") ?? "");
          const alt = (child.children ?? []).map((t) => t.content).join("") || child.content;
          images.push({
            key: `img_${++seq}`,
            src,
            alt,
            insideBlockquote: blockquoteDepth > 0,
          });
        } else if (child.type === "link_open") {
          links.push({
            href: String(child.attrGet("href") ?? ""),
            insideBlockquote: blockquoteDepth > 0,
          });
        }
      }
    }
  }

  return { images, links, hasBlockquote };
}

describe("markdownImagePolicy", () => {
  it("blocks automatic loading of http, https, protocol-relative, and relative URIs", () => {
    const httpsDecision = classifyMarkdownImageSource("https://example.com/tracker.png?id=1");
    expect(httpsDecision).toEqual({
      action: "placeholder",
      kind: "external_url",
      src: "https://example.com/tracker.png?id=1",
      hostname: "example.com",
      openableUrl: "https://example.com/tracker.png?id=1",
      loadableUrl: "https://example.com/tracker.png?id=1",
    });
    expect(shouldRenderMarkdownImage(httpsDecision)).toBe(false);

    const httpDecision = classifyMarkdownImageSource("http://insecure.example.org/pixel.gif");
    expect(httpDecision.action).toBe("placeholder");
    expect(httpDecision.kind).toBe("external_url");
    expect(httpDecision.hostname).toBe("insecure.example.org");
    expect(httpDecision.openableUrl).toBe("http://insecure.example.org/pixel.gif");
    expect(httpDecision.loadableUrl).toBe("http://insecure.example.org/pixel.gif");
    expect(shouldRenderMarkdownImage(httpDecision)).toBe(false);

    const protoRel = classifyMarkdownImageSource("//cdn.example.net/banner.webp");
    expect(protoRel).toEqual({
      action: "placeholder",
      kind: "protocol_relative",
      src: "//cdn.example.net/banner.webp",
      hostname: "cdn.example.net",
      openableUrl: null,
      loadableUrl: null,
    });
    expect(shouldRenderMarkdownImage(protoRel, new Set(["//cdn.example.net/banner.webp"]))).toBe(
      false,
    );

    for (const rel of ["/assets/secret.png", "./photo.jpg", "../up.png", "plain-file.png"]) {
      const relDecision = classifyMarkdownImageSource(rel);
      expect(relDecision.action).toBe("placeholder");
      expect(relDecision.kind).toBe("relative_uri");
      expect(relDecision.openableUrl).toBeNull();
      expect(relDecision.loadableUrl).toBeNull();
      expect(shouldRenderMarkdownImage(relDecision, new Set([rel]))).toBe(false);
    }
  });

  it("strips userinfo from displayed hostname and blocks dangerous schemes", () => {
    const withCreds = classifyMarkdownImageSource("https://user:secret@assets.example.com/a.png");
    expect(withCreds.hostname).toBe("assets.example.com");
    const placeholder = describeMarkdownImagePlaceholder(withCreds, "Chart");
    expect(placeholder.title).toBe("External image hidden · assets.example.com");
    expect(placeholder.title).not.toContain("secret");
    expect(placeholder.accessibilityLabel).toBe(
      "External image hidden · assets.example.com · Chart",
    );

    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:fetch('https://evil.test')",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "content://media/external/images/1",
      "java\tscript:alert(1)",
      "",
      "   ",
    ]) {
      const decision = classifyMarkdownImageSource(bad);
      expect(decision.action).toBe("placeholder");
      expect(["blocked_scheme", "invalid"]).toContain(decision.kind);
      expect(decision.openableUrl).toBeNull();
      expect(decision.loadableUrl).toBeNull();
      expect(shouldRenderMarkdownImage(decision, new Set([bad]))).toBe(false);
    }
  });

  it("allows bounded inline base64 raster data URIs and blocks SVG or oversized data URIs", () => {
    for (const mime of ["png", "jpeg", "jpg", "gif", "webp"]) {
      const uri = `data:image/${mime};base64,YWJjZA==`;
      const decision = classifyMarkdownImageSource(uri);
      expect(decision.action).toBe("allow_inline");
      expect(decision.kind).toBe("data_image");
      expect(shouldRenderMarkdownImage(decision)).toBe(true);
    }

    const upper = classifyMarkdownImageSource("DATA:IMAGE/PNG;BASE64,YWJj");
    expect(upper.action).toBe("allow_inline");
    expect(upper.src).toBe("data:image/png;base64,YWJj");

    const svg = classifyMarkdownImageSource("data:image/svg+xml;base64,PHN2Zy8+");
    expect(svg.action).toBe("placeholder");
    expect(svg.kind).toBe("blocked_data");
    expect(svg.loadableUrl).toBeNull();
    expect(shouldRenderMarkdownImage(svg)).toBe(false);

    const htmlData = classifyMarkdownImageSource("data:text/html,<script>alert(1)</script>");
    expect(htmlData.action).toBe("placeholder");
    expect(htmlData.kind).toBe("blocked_data");

    const prefix = "data:image/png;base64,";
    const oversized = prefix + "A".repeat(MAX_MARKDOWN_DATA_IMAGE_LENGTH - prefix.length + 1);
    const oversizedDecision = classifyMarkdownImageSource(oversized);
    expect(oversizedDecision.action).toBe("placeholder");
    expect(oversizedDecision.kind).toBe("oversized_data");
    expect(oversizedDecision.loadableUrl).toBeNull();
    expect(shouldRenderMarkdownImage(oversizedDecision)).toBe(false);

    expect(SAFE_MARKDOWN_IMAGE_HANDLERS).not.toContain("https://");
    expect(SAFE_MARKDOWN_IMAGE_HANDLERS).not.toContain("http://");
  });

  it("never invokes renderImage for external/relative images inside blockquotes or prose without opt-in, while preserving links", () => {
    const markdown = [
      "Here is a [normal link](https://docs.example.com/guide) and an inline ![logo](" +
        TINY_PNG +
        ").",
      "",
      "> Quoted [docs link](https://example.org/spec)",
      ">",
      "> ![Tracking pixel](https://tracker.example.com/p.png)",
      "> ![Relative asset](/private/token.png)",
      "> ![Protocol relative](//cdn.example.net/q.png)",
    ].join("\n");

    const parsed = parseMarkdownImagesAndLinks(markdown);
    expect(parsed.hasBlockquote).toBe(true);
    expect(parsed.links).toEqual([
      { href: "https://docs.example.com/guide", insideBlockquote: false },
      { href: "https://example.org/spec", insideBlockquote: true },
    ]);
    expect(parsed.images.filter((img) => img.insideBlockquote)).toHaveLength(3);

    const renderImage = vi.fn(({ key, uri }) => ({ kind: "image", key, uri }));
    const renderPlaceholder = vi.fn(({ key, description }) => ({
      kind: "placeholder",
      key,
      title: description.title,
    }));

    const rule = createMarkdownImageRule({
      revealedUrls: new Set(),
      renderImage,
      renderPlaceholder,
    });

    const outputs = [
      ...parsed.images.map((img) =>
        rule(
          { key: img.key, attributes: { src: img.src, alt: img.alt } },
          [],
          [],
          {},
          ["https://", "http://"],
          "https://",
        ),
      ),
      rule({ key: "img_js", attributes: { src: "javascript:alert(1)", alt: "Script" } }),
    ];

    expect(renderImage).toHaveBeenCalledTimes(1);
    expect(renderImage).toHaveBeenCalledWith(
      expect.objectContaining({ uri: TINY_PNG, alt: "logo" }),
    );
    expect(renderPlaceholder).toHaveBeenCalledTimes(4);
    expect(outputs).toEqual([
      { kind: "image", key: "img_1", uri: TINY_PNG },
      {
        kind: "placeholder",
        key: "img_2",
        title: "External image hidden · tracker.example.com",
      },
      { kind: "placeholder", key: "img_3", title: "Image hidden · relative path" },
      { kind: "placeholder", key: "img_4", title: "External image hidden · cdn.example.net" },
      { kind: "placeholder", key: "img_js", title: "Blocked image" },
    ]);
  });

  it("renders an external image only after explicit per-URI opt-in", () => {
    const externalUrl = "https://cdn.example.com/diagram.png";
    const renderImage = vi.fn(({ uri }) => ({ kind: "image", uri }));
    const renderPlaceholder = vi.fn(({ description }) => ({
      kind: "placeholder",
      title: description.title,
      canLoadImage: description.canLoadImage,
      canOpenLink: description.canOpenLink,
    }));

    const defaultRule = createMarkdownImageRule({
      renderImage,
      renderPlaceholder,
    });
    const beforeOptIn = defaultRule({
      key: "img_ext",
      attributes: { src: externalUrl, alt: "Architecture diagram" },
    });
    expect(renderImage).not.toHaveBeenCalled();
    expect(beforeOptIn).toEqual({
      kind: "placeholder",
      title: "External image hidden · cdn.example.com",
      canLoadImage: true,
      canOpenLink: true,
    });

    const optedInRule = createMarkdownImageRule({
      revealedUrls: new Set([externalUrl]),
      renderImage,
      renderPlaceholder,
    });
    const afterOptIn = optedInRule({
      key: "img_ext",
      attributes: { src: externalUrl, alt: "Architecture diagram" },
    });
    expect(renderImage).toHaveBeenCalledTimes(1);
    expect(afterOptIn).toEqual({ kind: "image", uri: externalUrl });
  });
});
