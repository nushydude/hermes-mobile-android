import { routeFromUrl } from "./notificationCore";

export interface ParsedNtfySubscription {
  normalizedUrl: string;
  hostLabel: string;
  wsUrl: string;
  topic: string;
}

export type NtfyFrame =
  | { event: "open"; time?: number }
  | { event: "keepalive" }
  | {
      event: "message";
      id: string;
      title?: string;
      message?: string;
      priority: number;
      click?: string;
      sequence_id?: string;
    }
  | {
      event: "message_clear";
      sequence_id: string;
      id?: string;
    };

export type NtfyMessageFrame = Extract<NtfyFrame, { event: "message" }>;

const TOPIC_SEGMENT_RE = /^\/([A-Za-z0-9_-]{1,64})$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SCHEME_RE = /^(ntfy|https):\/\//i;

const INVALID_URL_ERROR = "URL must be a private *.ts.net ntfy topic.";

function isValidTailnetHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (!lower.endsWith(".ts.net")) return false;
  const prefix = lower.slice(0, -".ts.net".length);
  if (!prefix) return false;
  const labels = prefix.split(".");
  return labels.every((label) => DNS_LABEL_RE.test(label));
}

export function parseNtfySubscriptionUrl(raw: string): ParsedNtfySubscription {
  if (typeof raw !== "string") {
    throw new Error(INVALID_URL_ERROR);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(INVALID_URL_ERROR);
  }
  if (trimmed.includes("\\") || trimmed.includes("?") || trimmed.includes("#")) {
    throw new Error(INVALID_URL_ERROR);
  }
  const schemeMatch = SCHEME_RE.exec(trimmed);
  if (!schemeMatch) {
    throw new Error(INVALID_URL_ERROR);
  }

  const httpsEquivalent = `https://${trimmed.slice(schemeMatch[0].length)}`;
  let parsed: URL;
  try {
    parsed = new URL(httpsEquivalent);
  } catch {
    throw new Error(INVALID_URL_ERROR);
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(INVALID_URL_ERROR);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!isValidTailnetHost(hostname)) {
    throw new Error(INVALID_URL_ERROR);
  }

  let portSuffix = "";
  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error(INVALID_URL_ERROR);
    }
    if (portNum !== 443) {
      portSuffix = `:${portNum}`;
    }
  }

  const pathMatch = TOPIC_SEGMENT_RE.exec(parsed.pathname);
  if (!pathMatch) {
    throw new Error(INVALID_URL_ERROR);
  }

  const topic = pathMatch[1];
  const hostLabel = `${hostname}${portSuffix}`;
  return {
    normalizedUrl: `https://${hostLabel}/${topic}`,
    hostLabel,
    wsUrl: `wss://${hostLabel}/${topic}/ws`,
    topic,
  };
}

export function parseNtfyFrame(raw: string): NtfyFrame | null {
  if (typeof raw !== "string" || !raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  const event = record.event;

  if (event === "open") {
    const time = record.time;
    return typeof time === "number" && Number.isSafeInteger(time) && time > 0
      ? { event, time }
      : { event };
  }
  if (event === "keepalive") return { event };

  if (event === "message") {
    if (typeof record.id !== "string" || record.id.length === 0) return null;
    const priority =
      typeof record.priority === "number" &&
      Number.isInteger(record.priority) &&
      record.priority >= 1 &&
      record.priority <= 5
        ? record.priority
        : 3;
    const click =
      typeof record.click === "string" && routeFromUrl(record.click) !== null
        ? record.click
        : undefined;
    const sequence_id =
      typeof record.sequence_id === "string" && record.sequence_id.trim().length > 0
        ? record.sequence_id
        : undefined;
    return {
      event: "message",
      id: record.id,
      ...(typeof record.title === "string" ? { title: record.title } : {}),
      ...(typeof record.message === "string" ? { message: record.message } : {}),
      priority,
      ...(click !== undefined ? { click } : {}),
      ...(sequence_id !== undefined ? { sequence_id } : {}),
    };
  }

  if (event === "message_clear") {
    if (typeof record.sequence_id !== "string" || record.sequence_id.trim().length === 0) {
      return null;
    }
    return {
      event: "message_clear",
      sequence_id: record.sequence_id,
      ...(typeof record.id === "string" && record.id.length > 0 ? { id: record.id } : {}),
    };
  }

  return null;
}

/** The server sends an `open` frame at once, so a longer wait means that nothing is there. */
export const NTFY_OPEN_MS = 30_000;

const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 30_000;

export function ntfyBackoffMs(attempt: number, random: number = Math.random()): number {
  const safeAttempt = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(safeAttempt, 10));
  const clampedRandom = Number.isFinite(random) ? Math.min(1, Math.max(0, random)) : 0.5;
  const jitter = 0.8 + clampedRandom * 0.4;
  return Math.round(base * jitter);
}
