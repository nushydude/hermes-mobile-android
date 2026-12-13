import type { ReactNode } from "react";

/** Maximum character length permitted for inline data:image base64 URIs in Markdown. */
export const MAX_MARKDOWN_DATA_IMAGE_LENGTH = 4 * 1024 * 1024;

/** Allowlisted inline image data URI prefixes for react-native-markdown-display defense-in-depth. */
export const SAFE_MARKDOWN_IMAGE_HANDLERS = [
  "data:image/png;base64,",
  "data:image/jpeg;base64,",
  "data:image/jpg;base64,",
  "data:image/gif;base64,",
  "data:image/webp;base64,",
] as const;

export type MarkdownImageKind =
  | "data_image"
  | "external_url"
  | "protocol_relative"
  | "relative_uri"
  | "oversized_data"
  | "blocked_data"
  | "blocked_scheme"
  | "invalid";

export type MarkdownImagePolicyDecision = {
  action: "allow_inline" | "placeholder";
  kind: MarkdownImageKind;
  src: string;
  hostname: string | null;
  openableUrl: string | null;
  loadableUrl: string | null;
};

export type MarkdownImagePlaceholderDescription = {
  title: string;
  altText: string;
  accessibilityLabel: string;
  canOpenLink: boolean;
  canLoadImage: boolean;
  openAccessibilityLabel: string;
  loadAccessibilityLabel: string;
};

export type MarkdownImageNode = {
  key?: string;
  attributes?: {
    src?: unknown;
    alt?: unknown;
  };
};

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|gif|webp);base64,([a-z0-9+/=]+)$/i;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:/i;

function normalizeAltText(rawAlt: unknown): string {
  return typeof rawAlt === "string" ? rawAlt.replace(/\s+/g, " ").trim() : "";
}

/**
 * Classify a Markdown image `src` attribute according to passive-media privacy policy.
 *
 * External HTTP/HTTPS URLs, protocol-relative (`//...`) URLs, and relative URIs are never
 * loaded automatically on mount/scroll/stream. Only bounded inline `data:image/*;base64` URIs
 * are permitted automatically.
 */
export function classifyMarkdownImageSource(rawSrc: unknown): MarkdownImagePolicyDecision {
  if (typeof rawSrc !== "string") {
    return {
      action: "placeholder",
      kind: "invalid",
      src: "",
      hostname: null,
      openableUrl: null,
      loadableUrl: null,
    };
  }

  const trimmed = rawSrc.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) {
    return {
      action: "placeholder",
      kind: "invalid",
      src: "",
      hostname: null,
      openableUrl: null,
      loadableUrl: null,
    };
  }

  if (/^data:/i.test(trimmed)) {
    const match = SAFE_DATA_IMAGE_RE.exec(trimmed);
    if (!match) {
      return {
        action: "placeholder",
        kind: "blocked_data",
        src: "",
        hostname: null,
        openableUrl: null,
        loadableUrl: null,
      };
    }
    const normalized = `data:image/${match[1].toLowerCase()};base64,${match[2]}`;
    if (normalized.length > MAX_MARKDOWN_DATA_IMAGE_LENGTH) {
      return {
        action: "placeholder",
        kind: "oversized_data",
        src: "",
        hostname: null,
        openableUrl: null,
        loadableUrl: null,
      };
    }
    return {
      action: "allow_inline",
      kind: "data_image",
      src: normalized,
      hostname: null,
      openableUrl: null,
      loadableUrl: normalized,
    };
  }

  if (trimmed.startsWith("//")) {
    let hostname: string | null = null;
    try {
      const parsed = new URL(`https:${trimmed}`);
      if (parsed.hostname) hostname = parsed.hostname;
    } catch {
      hostname = null;
    }
    return {
      action: "placeholder",
      kind: "protocol_relative",
      src: trimmed,
      hostname,
      openableUrl: null,
      loadableUrl: null,
    };
  }

  if (SCHEME_PREFIX_RE.test(trimmed)) {
    if (/^https?:/i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if ((parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname) {
          const normalized = parsed.toString();
          return {
            action: "placeholder",
            kind: "external_url",
            src: normalized,
            hostname: parsed.hostname,
            openableUrl: normalized,
            loadableUrl: normalized,
          };
        }
      } catch {
        // Fall through to invalid below.
      }
      return {
        action: "placeholder",
        kind: "invalid",
        src: "",
        hostname: null,
        openableUrl: null,
        loadableUrl: null,
      };
    }

    return {
      action: "placeholder",
      kind: "blocked_scheme",
      src: "",
      hostname: null,
      openableUrl: null,
      loadableUrl: null,
    };
  }

  return {
    action: "placeholder",
    kind: "relative_uri",
    src: trimmed,
    hostname: null,
    openableUrl: null,
    loadableUrl: null,
  };
}

/**
 * Determine whether an `<Image>` may be instantiated for a classified Markdown image node.
 * External URLs return `false` unless their exact normalized URL has been explicitly opted into.
 */
export function shouldRenderMarkdownImage(
  decision: MarkdownImagePolicyDecision,
  revealedUrls?: ReadonlySet<string> | null,
): boolean {
  if (decision.action === "allow_inline") return decision.loadableUrl !== null;
  if (!decision.loadableUrl || !revealedUrls) return false;
  return revealedUrls.has(decision.loadableUrl);
}

/** Build accessible copy and available tap actions for a hidden/blocked Markdown image card. */
export function describeMarkdownImagePlaceholder(
  decision: MarkdownImagePolicyDecision,
  rawAlt?: unknown,
): MarkdownImagePlaceholderDescription {
  const altText = normalizeAltText(rawAlt);
  let title: string;
  switch (decision.kind) {
    case "external_url":
      title = `External image hidden · ${decision.hostname ?? "external host"}`;
      break;
    case "protocol_relative":
      title = decision.hostname
        ? `External image hidden · ${decision.hostname}`
        : "External image hidden";
      break;
    case "relative_uri":
      title = "Image hidden · relative path";
      break;
    case "oversized_data":
      title = "Inline image hidden · exceeds size limit";
      break;
    case "data_image":
      title = "Inline image";
      break;
    case "blocked_data":
    case "blocked_scheme":
    case "invalid":
      title = "Blocked image";
      break;
  }

  const accessibilityLabel = altText ? `${title} · ${altText}` : title;
  return {
    title,
    altText,
    accessibilityLabel,
    canOpenLink: decision.openableUrl !== null,
    canLoadImage: decision.loadableUrl !== null,
    openAccessibilityLabel: decision.hostname
      ? `Open image link on ${decision.hostname}`
      : "Open image link",
    loadAccessibilityLabel: decision.hostname
      ? `Load external image from ${decision.hostname}`
      : "Load image",
  };
}

/**
 * Build a custom `image` render rule for `react-native-markdown-display`.
 * Ignores `defaultImageHandler` / `allowedImageHandlers` fallbacks so relative or off-origin URLs
 * can never auto-instantiate `<Image>` or `<FitImage>`.
 */
export function createMarkdownImageRule<TImage = ReactNode, TPlaceholder = ReactNode>(options: {
  revealedUrls?: ReadonlySet<string> | null;
  renderImage: (params: {
    key: string;
    uri: string;
    alt: string;
    decision: MarkdownImagePolicyDecision;
  }) => TImage;
  renderPlaceholder: (params: {
    key: string;
    decision: MarkdownImagePolicyDecision;
    alt: string;
    description: MarkdownImagePlaceholderDescription;
  }) => TPlaceholder;
}) {
  return (
    node: MarkdownImageNode,
    _children?: unknown,
    _parent?: unknown,
    _styles?: unknown,
    _allowedImageHandlers?: unknown,
    _defaultImageHandler?: unknown,
  ): TImage | TPlaceholder => {
    const key = typeof node?.key === "string" && node.key ? node.key : "md-image";
    const alt = normalizeAltText(node?.attributes?.alt);
    const decision = classifyMarkdownImageSource(node?.attributes?.src);

    if (shouldRenderMarkdownImage(decision, options.revealedUrls) && decision.loadableUrl) {
      return options.renderImage({
        key,
        uri: decision.loadableUrl,
        alt,
        decision,
      });
    }

    return options.renderPlaceholder({
      key,
      decision,
      alt,
      description: describeMarkdownImagePlaceholder(decision, alt),
    });
  };
}
