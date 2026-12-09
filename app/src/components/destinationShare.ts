export type DestinationShareFormat = "map_link" | "address_text";
export type DestinationInputKind = "address" | "coordinates" | "map_link";
export type DestinationCandidateKind = "map_link" | "coordinates";

export type DestinationCandidate = {
  kind: DestinationCandidateKind;
  value: string;
  label?: string;
};

export type DestinationSourceAnalysis = {
  mode: "single_candidate" | "multiple_candidates" | "prefill_text" | "manual_entry";
  candidates: DestinationCandidate[];
  initialText: string;
  notice?: string;
};

export type DestinationShareValid = {
  ok: true;
  kind: DestinationInputKind;
  normalizedInput: string;
  supportsFormatToggle: boolean;
  effectiveFormat: DestinationShareFormat;
  payload: string;
  openInMapsUrl: string;
};

export type DestinationShareInvalid = {
  ok: false;
  error: string;
};

export type DestinationShareBuild = DestinationShareValid | DestinationShareInvalid;

/** Provisional default until real-phone Tesla share-receiver testing confirms the best format. */
export const DEFAULT_DESTINATION_FORMAT: DestinationShareFormat = "map_link";
export const MAX_ADDRESS_LENGTH = 500;
export const MAX_MAP_URL_LENGTH = 2048;

const GOOGLE_MAPS_SEARCH_BASE = "https://www.google.com/maps/search/?api=1&query=";
const UNSUPPORTED_CONTROL_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
const ANY_URL_CONTROL_RE = /[\u0000-\u001F\u007F\s\u202A-\u202E\u2066-\u2069]/;
const SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:/i;
const EMBEDDED_WEB_URL_RE = /\bhttps?:\/\/\S+/i;
const EXACT_COORD_RE = /^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/;
const PROSE_COORD_RE =
  /(?<![\w./-])([+-]?(?:90(?:\.0+)?|[1-8]?\d\.\d{2,}))\s*,\s*([+-]?(?:180(?:\.0+)?|1[0-7]\d\.\d{2,}|[1-9]?\d\.\d{2,}))(?![\w.-])/g;
const MARKDOWN_LINK_RE =
  /\[([^\]\r\n]{1,120})\]\((https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*)\)/gi;
const BARE_URL_RE = /\bhttps?:\/\/[^\s<>]+/gi;

const GOOGLE_MAPS_HOST_RE = /^maps\.google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const GOOGLE_MAIN_HOST_RE = /^(?:www\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const COMPACT_PREFILL_MAX_LENGTH = 160;
const COMPACT_PREFILL_MAX_LINES = 3;

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

function hasUrlPayload(url: URL): boolean {
  return url.pathname.length > 1 || url.search.length > 1 || url.hash.length > 1;
}

function isAllowedPublicMapHostnameAndPath(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  if (GOOGLE_MAPS_HOST_RE.test(host)) return hasUrlPayload(url);
  if (GOOGLE_MAIN_HOST_RE.test(host)) {
    if (path === "/maps" || path === "/maps/") return url.search.length > 1 || url.hash.length > 1;
    return path.startsWith("/maps/") && path.length > "/maps/".length;
  }
  if (host === "maps.app.goo.gl") return path.length > 1;
  if (host === "goo.gl") return path.startsWith("/maps/") && path.length > "/maps/".length;
  if (host === "maps.apple.com") return hasUrlPayload(url);
  if (host === "waze.com" || host === "www.waze.com")
    return path === "/ul" || path.startsWith("/ul/") || path.startsWith("/live-map");
  if (host === "openstreetmap.org" || host === "www.openstreetmap.org" || host === "osm.org")
    return hasUrlPayload(url);
  return false;
}

/** Validate a single trimmed string as an allowed HTTPS public map link. */
export function isAllowedPublicMapUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_MAP_URL_LENGTH) return false;
  if (ANY_URL_CONTROL_RE.test(trimmed)) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  return isAllowedPublicMapHostnameAndPath(parsed);
}

/** Build a Google Maps search URL for a query string without inventing coordinates or place IDs. */
export function buildGoogleMapsSearchUrl(query: string): string {
  return `${GOOGLE_MAPS_SEARCH_BASE}${encodeURIComponent(query)}`;
}

function parseCoordinatePair(
  raw: string,
): { latStr: string; lngStr: string; valid: boolean } | null {
  const match = EXACT_COORD_RE.exec(raw);
  if (!match) return null;
  const latStr = match[1].replace(/^\+/, "");
  const lngStr = match[2].replace(/^\+/, "");
  const lat = Number(latStr);
  const lng = Number(lngStr);
  const valid =
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;
  return { latStr, lngStr, valid };
}

function addressToSearchQuery(address: string): string {
  const lines = address
    .split("\n")
    .map((line) => line.trim().replace(/[ \t]+/g, " "))
    .filter(Boolean);
  let query = "";
  for (const line of lines) {
    if (!query) query = line;
    else query += query.endsWith(",") ? ` ${line}` : `, ${line}`;
  }
  return query;
}

function stripTrailingUrlPunctuation(raw: string): string {
  let value = raw;
  while (value.length > 0) {
    const last = value[value.length - 1];
    if (
      last === "." ||
      last === "," ||
      last === ";" ||
      last === ":" ||
      last === "!" ||
      last === "?"
    ) {
      value = value.slice(0, -1);
      continue;
    }
    if (last === ")" || last === "]" || last === ">" || last === '"' || last === "'") {
      if (last === ")") {
        const opens = (value.match(/\(/g) ?? []).length;
        const closes = (value.match(/\)/g) ?? []).length;
        if (closes > opens) {
          value = value.slice(0, -1);
          continue;
        }
      } else if (last === "]") {
        const opens = (value.match(/\[/g) ?? []).length;
        const closes = (value.match(/\]/g) ?? []).length;
        if (closes > opens) {
          value = value.slice(0, -1);
          continue;
        }
      } else {
        value = value.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return value;
}

/**
 * Extract only deterministic structured destination candidates (public map links and explicit
 * decimal coordinates) in order of appearance, without guessing prose addresses.
 */
export function extractStructuredCandidates(source: string): DestinationCandidate[] {
  const text = normalizeNewlines(source);
  type Match = { start: number; end: number; candidate: DestinationCandidate };
  const matches: Match[] = [];
  const occupied: Array<{ start: number; end: number }> = [];
  const overlaps = (start: number, end: number) =>
    occupied.some((range) => start < range.end && end > range.start);

  MARKDOWN_LINK_RE.lastIndex = 0;
  let md: RegExpExecArray | null;
  while ((md = MARKDOWN_LINK_RE.exec(text))) {
    const start = md.index;
    const end = start + md[0].length;
    const label = md[1].trim();
    const url = stripTrailingUrlPunctuation(md[2]);
    occupied.push({ start, end });
    if (isAllowedPublicMapUrl(url)) {
      matches.push({
        start,
        end,
        candidate: { kind: "map_link", value: url, ...(label && label !== url ? { label } : {}) },
      });
    }
  }

  BARE_URL_RE.lastIndex = 0;
  let bare: RegExpExecArray | null;
  while ((bare = BARE_URL_RE.exec(text))) {
    const start = bare.index;
    const end = start + bare[0].length;
    if (overlaps(start, end)) continue;
    const url = stripTrailingUrlPunctuation(bare[0]);
    occupied.push({ start, end: start + url.length });
    if (isAllowedPublicMapUrl(url)) {
      matches.push({ start, end: start + url.length, candidate: { kind: "map_link", value: url } });
    }
  }

  PROSE_COORD_RE.lastIndex = 0;
  let coord: RegExpExecArray | null;
  while ((coord = PROSE_COORD_RE.exec(text))) {
    const start = coord.index;
    const end = start + coord[0].length;
    if (overlaps(start, end)) continue;
    const parsed = parseCoordinatePair(`${coord[1]}, ${coord[2]}`);
    if (!parsed?.valid) continue;
    matches.push({
      start,
      end,
      candidate: { kind: "coordinates", value: `${parsed.latStr}, ${parsed.lngStr}` },
    });
  }

  matches.sort((a, b) => a.start - b.start);
  const deduped: DestinationCandidate[] = [];
  const seen = new Set<string>();
  for (const item of matches) {
    const key = `${item.candidate.kind}:${item.candidate.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item.candidate);
  }
  return deduped;
}

const ADDRESS_ABBREV_RE =
  /\b(?:st|rd|dr|mt|ft|ln|ct|pl|sq|ave|blvd|pkwy|hwy|ste|apt|bldg|fl|no|jr|sr|n|s|e|w|ne|nw|se|sw)$/i;

function hasSentenceBreak(trimmed: string): boolean {
  if (/[!?]\s+\S/.test(trimmed)) return true;
  const re = /\.\s+\S/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(trimmed))) {
    const before = trimmed.slice(0, match.index);
    if (!ADDRESS_ABBREV_RE.test(before)) return true;
  }
  return false;
}

function isCompactDirectDestination(trimmed: string): boolean {
  if (!trimmed || trimmed.length > COMPACT_PREFILL_MAX_LENGTH) return false;
  const lines = trimmed.split("\n");
  if (lines.length > COMPACT_PREFILL_MAX_LINES) return false;
  if (/```|^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+\.\s|>)/m.test(trimmed)) return false;
  // Avoid pre-filling multi-sentence chat replies as if they were a single address.
  if (hasSentenceBreak(trimmed)) return false;
  if (EMBEDDED_WEB_URL_RE.test(trimmed)) return false;
  return true;
}

/**
 * Determine the initial state of the destination review sheet from either a full message or an
 * explicit user text selection.
 */
export function analyzeDestinationSource(
  source: string,
  fromSelection: boolean,
): DestinationSourceAnalysis {
  const normalized = normalizeNewlines(source);
  const trimmed = normalized.trim();
  const candidates = extractStructuredCandidates(normalized);

  if (candidates.length > 1) {
    return {
      mode: "multiple_candidates",
      candidates,
      initialText: "",
      notice: "Multiple locations were found. Choose one to review before sharing.",
    };
  }

  if (candidates.length === 1) {
    return {
      mode: "single_candidate",
      candidates,
      initialText: candidates[0].value,
    };
  }

  if (fromSelection) {
    return {
      mode: "prefill_text",
      candidates: [],
      initialText: trimmed,
    };
  }

  if (isCompactDirectDestination(trimmed)) {
    return {
      mode: "prefill_text",
      candidates: [],
      initialText: trimmed,
    };
  }

  return {
    mode: "manual_entry",
    candidates: [],
    initialText: "",
    notice:
      "Enter just the destination, or select it from the message so surrounding chat text isn’t shared.",
  };
}

/**
 * Validate the reviewed destination input and build the exact outbound payload without truncation.
 */
export function buildDestinationShare(
  rawInput: string,
  requestedFormat: DestinationShareFormat = DEFAULT_DESTINATION_FORMAT,
): DestinationShareBuild {
  const normalized = normalizeNewlines(rawInput);
  const trimmed = normalized.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter an address, coordinates, or public map link." };
  }
  if (UNSUPPORTED_CONTROL_RE.test(trimmed)) {
    return { ok: false, error: "Destination contains unsupported control characters." };
  }

  if (SCHEME_PREFIX_RE.test(trimmed)) {
    if (ANY_URL_CONTROL_RE.test(trimmed)) {
      return {
        ok: false,
        error:
          "Share either a single public map link or a plain address, not mixed text and links.",
      };
    }
    if (trimmed.length > MAX_MAP_URL_LENGTH) {
      return {
        ok: false,
        error: `Map link is too long (maximum ${MAX_MAP_URL_LENGTH.toLocaleString("en-US")} characters).`,
      };
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, error: "Enter a valid public map link." };
    }
    if (parsed.protocol === "http:") {
      return { ok: false, error: "Only HTTPS public map links can be shared as links." };
    }
    if (parsed.protocol !== "https:") {
      return {
        ok: false,
        error:
          "Only HTTPS public map links (Google Maps, Apple Maps, Waze, or OpenStreetMap) are supported.",
      };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: "Map links cannot contain embedded credentials." };
    }
    if (!isAllowedPublicMapHostnameAndPath(parsed)) {
      return {
        ok: false,
        error:
          "Only public map links (Google Maps, Apple Maps, Waze, or OpenStreetMap) are supported.",
      };
    }
    return {
      ok: true,
      kind: "map_link",
      normalizedInput: trimmed,
      supportsFormatToggle: false,
      effectiveFormat: "map_link",
      payload: trimmed,
      openInMapsUrl: trimmed,
    };
  }

  if (EMBEDDED_WEB_URL_RE.test(trimmed)) {
    return {
      ok: false,
      error: "Share either a single public map link or a plain address, not mixed text and links.",
    };
  }

  const coords = parseCoordinatePair(trimmed);
  if (coords) {
    if (!coords.valid) {
      return {
        ok: false,
        error:
          "Coordinates must have latitude between -90 and 90 and longitude between -180 and 180.",
      };
    }
    const display = `${coords.latStr}, ${coords.lngStr}`;
    const mapsUrl = buildGoogleMapsSearchUrl(`${coords.latStr},${coords.lngStr}`);
    if (mapsUrl.length > MAX_MAP_URL_LENGTH) {
      return {
        ok: false,
        error: `Generated map link is too long (maximum ${MAX_MAP_URL_LENGTH.toLocaleString("en-US")} characters).`,
      };
    }
    return {
      ok: true,
      kind: "coordinates",
      normalizedInput: display,
      supportsFormatToggle: true,
      effectiveFormat: requestedFormat,
      payload: requestedFormat === "map_link" ? mapsUrl : display,
      openInMapsUrl: mapsUrl,
    };
  }

  if (trimmed.length > MAX_ADDRESS_LENGTH) {
    return {
      ok: false,
      error: `Destination is too long (maximum ${MAX_ADDRESS_LENGTH} characters). Trim it to just the destination.`,
    };
  }

  const searchQuery = addressToSearchQuery(trimmed);
  const mapsUrl = buildGoogleMapsSearchUrl(searchQuery);
  if (requestedFormat === "map_link" && mapsUrl.length > MAX_MAP_URL_LENGTH) {
    return {
      ok: false,
      error: `Generated map link is too long (maximum ${MAX_MAP_URL_LENGTH.toLocaleString("en-US")} characters). Shorten the address or switch to Address text.`,
    };
  }
  if (mapsUrl.length > MAX_MAP_URL_LENGTH) {
    return {
      ok: true,
      kind: "address",
      normalizedInput: trimmed,
      supportsFormatToggle: true,
      effectiveFormat: "address_text",
      payload: trimmed,
      openInMapsUrl: "",
    };
  }

  return {
    ok: true,
    kind: "address",
    normalizedInput: trimmed,
    supportsFormatToggle: true,
    effectiveFormat: requestedFormat,
    payload: requestedFormat === "map_link" ? mapsUrl : trimmed,
    openInMapsUrl: mapsUrl,
  };
}

/**
 * Guard outbound share/open calls against rapid double-taps and stale conversations.
 * Android's Share.share resolves as soon as the chooser launches, so a short cooldown
 * prevents a second accidental tap from opening a duplicate share sheet.
 */
export function createShareLaunchGate(options?: { cooldownMs?: number; now?: () => number }) {
  const cooldownMs = options?.cooldownMs ?? 600;
  const now = options?.now ?? (() => Date.now());
  let active = false;
  let lastStartedAt = -Infinity;

  return {
    isBusy: () => active,
    reset: () => {
      active = false;
      lastStartedAt = -Infinity;
    },
    run: async <T>(
      isCurrent: () => boolean,
      task: () => Promise<T>,
    ): Promise<{ status: "ran"; value: T } | { status: "blocked" }> => {
      if (active || !isCurrent()) return { status: "blocked" };
      const startedAt = now();
      if (startedAt - lastStartedAt < cooldownMs) return { status: "blocked" };
      active = true;
      lastStartedAt = startedAt;
      try {
        if (!isCurrent()) return { status: "blocked" };
        const value = await task();
        return { status: "ran", value };
      } finally {
        active = false;
      }
    },
  };
}
