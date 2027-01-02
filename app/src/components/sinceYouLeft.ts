import type { ConnectionState } from "@hermes-mobile/protocol";
import type { AppState, ChatState, SessionRow } from "../types";
import type { FleetState } from "../state/fleetStore";

export type SinceYouLeftSectionId =
  "needs_you" | "finished" | "delivery_uncertain" | "could_not_check";

export type SinceYouLeftActionKind = "review" | "open_chat" | "retry_session";

export interface SinceYouLeftAttentionEntry {
  sessionId: string;
  sessionTitle?: string;
  promptId: string;
  kind: "approval" | "clarify";
  command?: string;
  description?: string;
  question?: string;
  stale?: boolean;
  verified?: boolean;
  origin?: string;
  lastCheckedAt?: number | null;
}

export interface SinceYouLeftItem {
  key: string;
  origin: string;
  sessionId: string;
  eventId: string;
  sessionTitle: string;
  section: SinceYouLeftSectionId;
  summary: string;
  timestampMs: number | null;
  timeLabel: string | null;
  actionLabel: string;
  actionKind: SinceYouLeftActionKind;
  promptId?: string;
  stale?: boolean;
  verified?: boolean;
}

export interface SinceYouLeftSection {
  id: SinceYouLeftSectionId;
  title: string;
  items: SinceYouLeftItem[];
}

export interface SinceYouLeftModel {
  headerText: string;
  sinceLabel: string;
  coverageLabel: string;
  hasGap: boolean;
  coverageGaps: string[];
  sections: SinceYouLeftSection[];
  totalCount: number;
  canShowAllClear: boolean;
}

export interface BuildSinceYouLeftInput {
  origin: string;
  lastReviewedAt: number | null;
  now?: number;
  connected: boolean;
  connectionState?: ConnectionState;
  /**
   * Pagination flag indicating the gateway has >200 older stored chats.
   * Normal steady-state — all live chats are fetched separately and checked,
   * so this is not treated as a coverage gap or actionable warning.
   */
  historyTruncated?: boolean;
  sessions: readonly SessionRow[];
  chats: Readonly<
    Record<
      string,
      | (ChatState & {
          transcriptIncomplete?: boolean;
          transcriptSyncError?: string | null;
        })
      | undefined
    >
  >;
  attentionItems: readonly SinceYouLeftAttentionEntry[];
  outbox: AppState["outbox"];
  queuedEdits: AppState["queuedEdits"];
  fleet: Pick<
    FleetState,
    | "sessionCoverage"
    | "checkedCount"
    | "totalEligibleCount"
    | "failedSessionIds"
    | "partialCoverage"
    | "rosterFailed"
    | "lastRefreshAt"
    | "approvalDiscoverySupported"
    | "error"
  >;
  pendingSessionTitles?: Readonly<Record<string, string>>;
  formatTime?: (timestampMs: number) => string;
}

const FIRST_CHECK_WINDOW_MS = 24 * 60 * 60 * 1000;

export function buildSinceYouLeftKey(origin: string, sessionId: string, eventId: string): string {
  const safeOrigin = origin.trim() || "local";
  return `${safeOrigin}\0${sessionId}\0${eventId}`;
}

export function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value < 1e12 ? Math.floor(value * 1000) : Math.floor(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const asNumber = Number(trimmed);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return asNumber < 1e12 ? Math.floor(asNumber * 1000) : Math.floor(asNumber);
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  }
  return null;
}

function sanitizeSingleLine(value: unknown, limit = 100): string {
  if (typeof value !== "string") return "";
  const chars = Array.from(
    value
      .slice(0, 1000)
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
      .replace(/\s+/gu, " ")
      .trim(),
  );
  return chars.length > limit ? `${chars.slice(0, limit - 1).join("")}…` : chars.join("");
}

export function defaultFormatShortTime(timestampMs: number, referenceNow = Date.now()): string {
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return "unknown time";
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const period = hours >= 12 ? "pm" : "am";
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  const timeStr = `${hour12}:${minutes} ${period}`;

  const ref = new Date(referenceNow);
  const sameDay =
    date.getFullYear() === ref.getFullYear() &&
    date.getMonth() === ref.getMonth() &&
    date.getDate() === ref.getDate();
  if (sameDay) return timeStr;

  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${months[date.getMonth()]} ${date.getDate()}, ${timeStr}`;
}

function compareItemsChronologically(a: SinceYouLeftItem, b: SinceYouLeftItem): number {
  const ta = a.timestampMs ?? Number.MAX_SAFE_INTEGER;
  const tb = b.timestampMs ?? Number.MAX_SAFE_INTEGER;
  if (ta !== tb) return ta - tb;
  const sidCmp = a.sessionId.localeCompare(b.sessionId);
  if (sidCmp !== 0) return sidCmp;
  return a.eventId.localeCompare(b.eventId);
}

export function buildSinceYouLeft(input: BuildSinceYouLeftInput): SinceYouLeftModel {
  const now = typeof input.now === "number" && Number.isFinite(input.now) ? input.now : Date.now();
  const origin = input.origin.trim() || "local";
  const formatTime = input.formatTime ?? ((ts: number) => defaultFormatShortTime(ts, now));

  const sessionById = new Map<string, SessionRow>();
  for (const row of input.sessions) {
    if (row?.id) sessionById.set(row.id, row);
  }

  const titleById = new Map<string, string>();
  for (const row of input.sessions) {
    if (row?.id && typeof row.title === "string" && row.title.trim()) {
      titleById.set(row.id, sanitizeSingleLine(row.title, 60));
    }
  }
  for (const entry of input.attentionItems) {
    if (entry.sessionId && entry.sessionTitle?.trim() && !titleById.has(entry.sessionId)) {
      titleById.set(entry.sessionId, sanitizeSingleLine(entry.sessionTitle, 60));
    }
  }
  if (input.pendingSessionTitles) {
    for (const [sid, title] of Object.entries(input.pendingSessionTitles)) {
      if (title.trim()) titleById.set(sid, sanitizeSingleLine(title, 60));
    }
  }
  const titleFor = (sid: string) => titleById.get(sid) || "Untitled chat";

  const dedup = new Map<string, SinceYouLeftItem>();
  const addItem = (item: SinceYouLeftItem) => {
    if (!dedup.has(item.key)) {
      dedup.set(item.key, item);
    }
  };

  // 1. Needs you
  const sessionsWithPrompts = new Set<string>();
  for (const entry of input.attentionItems) {
    if (!entry.sessionId || !entry.promptId) continue;
    sessionsWithPrompts.add(entry.sessionId);
    const itemOrigin = entry.origin?.trim() || origin;
    const eventId = `prompt:${entry.promptId}`;
    const key = buildSinceYouLeftKey(itemOrigin, entry.sessionId, eventId);
    const row = sessionById.get(entry.sessionId);
    const timestampMs =
      parseTimestampMs(row?.last_active_at) ??
      (typeof entry.lastCheckedAt === "number" ? entry.lastCheckedAt : null);

    let baseSummary =
      sanitizeSingleLine(entry.command, 90) ||
      sanitizeSingleLine(entry.question, 90) ||
      sanitizeSingleLine(entry.description, 90) ||
      (entry.kind === "approval" ? "Approval requested" : "Question waiting");

    if (entry.stale) {
      baseSummary = `${baseSummary} · Stale (refresh failed)`;
    } else if (entry.verified === false) {
      baseSummary = `${baseSummary} · Verify in chat`;
    }

    const canReviewDirectly = !entry.stale && entry.verified !== false;
    addItem({
      key,
      origin: itemOrigin,
      sessionId: entry.sessionId,
      eventId,
      sessionTitle: titleFor(entry.sessionId),
      section: "needs_you",
      summary: baseSummary,
      timestampMs,
      timeLabel: timestampMs !== null ? formatTime(timestampMs) : null,
      actionLabel: canReviewDirectly ? "Review" : "Open chat",
      actionKind: canReviewDirectly ? "review" : "open_chat",
      promptId: entry.promptId,
      stale: entry.stale,
      verified: entry.verified,
    });
  }

  for (const row of input.sessions) {
    if (row?.id && (row.needs_attention || (input.chats[row.id]?.prompts?.length ?? 0) > 0)) {
      sessionsWithPrompts.add(row.id);
    }
  }

  // 3. Delivery uncertain (computed before Finished so uncertain sessions aren't mislabeled finished)
  const sessionsWithUncertainDelivery = new Set<string>();
  for (const outItem of input.outbox) {
    if (!outItem?.session_id || !outItem.submission_id) continue;
    sessionsWithUncertainDelivery.add(outItem.session_id);
    const eventId = `delivery:${outItem.submission_id}`;
    const key = buildSinceYouLeftKey(origin, outItem.session_id, eventId);
    const row = sessionById.get(outItem.session_id);
    const timestampMs = parseTimestampMs(row?.last_active_at);
    const err = sanitizeSingleLine(outItem.error, 100);
    addItem({
      key,
      origin,
      sessionId: outItem.session_id,
      eventId,
      sessionTitle: titleFor(outItem.session_id),
      section: "delivery_uncertain",
      summary:
        err ||
        (input.connected ? "Queued — awaiting gateway receipt" : "Offline — awaiting delivery"),
      timestampMs,
      timeLabel: timestampMs !== null ? formatTime(timestampMs) : null,
      actionLabel: "Check receipt",
      actionKind: "open_chat",
    });
  }

  for (const editItem of input.queuedEdits) {
    if (!editItem?.session_id || !editItem.submission_id) continue;
    sessionsWithUncertainDelivery.add(editItem.session_id);
    const eventId = `edit:${editItem.submission_id}`;
    const key = buildSinceYouLeftKey(origin, editItem.session_id, eventId);
    const row = sessionById.get(editItem.session_id);
    const timestampMs = parseTimestampMs(row?.last_active_at);
    const err = sanitizeSingleLine(editItem.error, 100);
    addItem({
      key,
      origin,
      sessionId: editItem.session_id,
      eventId,
      sessionTitle: titleFor(editItem.session_id),
      section: "delivery_uncertain",
      summary: err || "Queued edit — awaiting confirmation",
      timestampMs,
      timeLabel: timestampMs !== null ? formatTime(timestampMs) : null,
      actionLabel: "Check receipt",
      actionKind: "open_chat",
    });
  }

  for (const [sid, chat] of Object.entries(input.chats)) {
    if (!chat) continue;
    const row = sessionById.get(sid);
    const timestampMs = parseTimestampMs(row?.last_active_at);

    if (Array.isArray(chat.pending)) {
      for (let idx = 0; idx < chat.pending.length; idx++) {
        const pendingEntry = chat.pending[idx];
        if (!pendingEntry || typeof pendingEntry !== "object") continue;
        const record = pendingEntry as Record<string, unknown>;
        if (record.status !== "unknown") continue;
        sessionsWithUncertainDelivery.add(sid);
        const stableId =
          typeof record.submission_id === "string" && record.submission_id
            ? record.submission_id
            : typeof record.admission_id === "string" && record.admission_id
              ? record.admission_id
              : `pending-${idx}`;
        const eventId = `delivery:${stableId}`;
        const key = buildSinceYouLeftKey(origin, sid, eventId);
        addItem({
          key,
          origin,
          sessionId: sid,
          eventId,
          sessionTitle: titleFor(sid),
          section: "delivery_uncertain",
          summary: "Connection dropped after send — check receipt",
          timestampMs,
          timeLabel: timestampMs !== null ? formatTime(timestampMs) : null,
          actionLabel: "Check receipt",
          actionKind: "open_chat",
        });
      }
    }

    if (Array.isArray(chat.localMessages)) {
      for (const localMsg of chat.localMessages) {
        if (!localMsg || localMsg.status !== "failed" || !localMsg.submission_id) continue;
        sessionsWithUncertainDelivery.add(sid);
        const eventId = `delivery:${localMsg.submission_id}`;
        const key = buildSinceYouLeftKey(origin, sid, eventId);
        addItem({
          key,
          origin,
          sessionId: sid,
          eventId,
          sessionTitle: titleFor(sid),
          section: "delivery_uncertain",
          summary: "Send failed — open chat to inspect or retry",
          timestampMs,
          timeLabel: timestampMs !== null ? formatTime(timestampMs) : null,
          actionLabel: "Check receipt",
          actionKind: "open_chat",
        });
      }
    }
  }

  // 2. Finished since lastReviewedAt
  for (const row of input.sessions) {
    if (!row?.id || row.id.startsWith("creating:")) continue;
    const chat = input.chats[row.id];
    const isRunning = row.running === true || chat?.running === true;
    const hasCoverageError = input.fleet.sessionCoverage[row.id]?.status === "error";
    if (
      isRunning ||
      sessionsWithPrompts.has(row.id) ||
      sessionsWithUncertainDelivery.has(row.id) ||
      hasCoverageError
    ) {
      continue;
    }

    const activeAt = parseTimestampMs(row.last_active_at);
    const matchesReviewWindow =
      input.lastReviewedAt !== null
        ? activeAt !== null && activeAt > input.lastReviewedAt
        : row.unread === true || (activeAt !== null && now - activeAt <= FIRST_CHECK_WINDOW_MS);

    if (!matchesReviewWindow) continue;

    const eventId = `finished:${row.id}:${activeAt ?? "unread"}`;
    const key = buildSinceYouLeftKey(origin, row.id, eventId);
    const preview = sanitizeSingleLine(row.preview, 100);
    addItem({
      key,
      origin,
      sessionId: row.id,
      eventId,
      sessionTitle: titleFor(row.id),
      section: "finished",
      summary: preview || "Turn completed",
      timestampMs: activeAt,
      timeLabel: activeAt !== null ? formatTime(activeAt) : null,
      actionLabel: "Open answer",
      actionKind: "open_chat",
    });
  }

  // 4. Could not check
  let uncheckedCount = 0;
  for (const [sid, entry] of Object.entries(input.fleet.sessionCoverage)) {
    if (!entry || (entry.status !== "error" && entry.status !== "unchecked")) continue;
    if (entry.status === "unchecked") uncheckedCount++;
    const eventId = `coverage:${sid}:${entry.status}`;
    const key = buildSinceYouLeftKey(origin, sid, eventId);
    const lastSeen =
      entry.lastCheckedAt !== null
        ? `Last seen ${formatTime(entry.lastCheckedAt)}`
        : "Not yet checked";
    const errText = entry.error ? sanitizeSingleLine(entry.error, 70) : "";
    const summary =
      entry.status === "error" && errText
        ? `${lastSeen} · ${errText}`
        : entry.status === "unchecked" && errText
          ? `${lastSeen} · ${errText}`
          : lastSeen;

    const discoveryUnsupported = input.fleet.approvalDiscoverySupported === false;
    addItem({
      key,
      origin,
      sessionId: sid,
      eventId,
      sessionTitle: titleFor(sid),
      section: "could_not_check",
      summary,
      timestampMs: entry.lastCheckedAt,
      timeLabel: entry.lastCheckedAt !== null ? formatTime(entry.lastCheckedAt) : null,
      actionLabel: discoveryUnsupported ? "Open chat" : "Retry",
      actionKind: discoveryUnsupported ? "open_chat" : "retry_session",
    });
  }

  const sectionBuckets: Record<SinceYouLeftSectionId, SinceYouLeftItem[]> = {
    needs_you: [],
    finished: [],
    delivery_uncertain: [],
    could_not_check: [],
  };

  for (const item of dedup.values()) {
    sectionBuckets[item.section].push(item);
  }
  for (const bucket of Object.values(sectionBuckets)) {
    bucket.sort(compareItemsChronologically);
  }

  const sectionMeta: Array<{ id: SinceYouLeftSectionId; title: string }> = [
    { id: "needs_you", title: "Needs you" },
    { id: "finished", title: "Finished" },
    { id: "delivery_uncertain", title: "Delivery uncertain" },
    { id: "could_not_check", title: "Could not check" },
  ];

  const sections: SinceYouLeftSection[] = sectionMeta
    .map((meta) => ({
      id: meta.id,
      title: meta.title,
      items: sectionBuckets[meta.id],
    }))
    .filter((section) => section.items.length > 0);

  const coverageGaps: string[] = [];
  if (!input.connected) {
    const label =
      input.connectionState === "auth-failed"
        ? "rejecting the token"
        : input.connectionState === "refused"
          ? "refusing the connection"
          : (input.connectionState ?? "offline");
    coverageGaps.push(`Gateway is ${label}. Showing last saved status until it reconnects.`);
  }
  if (input.fleet.approvalDiscoverySupported === false) {
    coverageGaps.push(
      "This gateway can't check background chats for waiting approvals — open a chat to check it.",
    );
  } else if (input.fleet.failedSessionIds.length > 0) {
    const n = input.fleet.failedSessionIds.length;
    const firstSessionError = input.fleet.failedSessionIds
      .map((sid) => input.fleet.sessionCoverage[sid]?.error)
      .find((err) => typeof err === "string" && err.trim().length > 0);
    const detail = firstSessionError ?? (input.fleet.rosterFailed ? null : input.fleet.error);
    coverageGaps.push(
      `Couldn't check ${n} ${n === 1 ? "chat" : "chats"}${detail ? ` (${sanitizeSingleLine(detail, 70)})` : ""}.`,
    );
  }
  if (uncheckedCount > 0 && input.fleet.approvalDiscoverySupported !== false) {
    coverageGaps.push(
      `${uncheckedCount} ${uncheckedCount === 1 ? "chat hasn't" : "chats haven't"} been checked yet.`,
    );
  }
  const hasTranscriptGap = Object.values(input.chats).some(
    (chat) =>
      !!chat &&
      (chat.partialUnavailable === true ||
        chat.transcriptIncomplete === true ||
        !!chat.transcriptSyncError),
  );
  if (hasTranscriptGap) {
    coverageGaps.push("Some messages missed live sync — open the chat to reload them.");
  }
  if (
    input.fleet.rosterFailed === true ||
    (input.fleet.partialCoverage && coverageGaps.length === 0)
  ) {
    coverageGaps.push(
      `Couldn't refresh the full list of active chats${input.fleet.error ? ` (${sanitizeSingleLine(input.fleet.error, 70)})` : ""}.`,
    );
  }

  const hasGap =
    coverageGaps.length > 0 ||
    input.fleet.partialCoverage ||
    input.fleet.failedSessionIds.length > 0;

  const sinceLabel =
    input.lastReviewedAt !== null ? `Since ${formatTime(input.lastReviewedAt)}` : "First check";
  const coverageLabel = `${input.fleet.checkedCount} of ${input.fleet.totalEligibleCount} chats checked`;
  const headerText = `${sinceLabel} · ${coverageLabel}`;
  const totalCount = dedup.size;
  const canShowAllClear = !hasGap && input.connected && totalCount === 0;

  return {
    headerText,
    sinceLabel,
    coverageLabel,
    hasGap,
    coverageGaps,
    sections,
    totalCount,
    canShowAllClear,
  };
}
