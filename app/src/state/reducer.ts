import type { GatewayEvent, Snapshot } from "@hermes-mobile/protocol";
import type { ChatState, SessionRow } from "../types";
import { FAILED, noteDelivery, STOPPED } from "./deliveries";
import { modelNotice } from "./modelNotice";
import { withDeadlines } from "./promptDeadline";

const obj = (v: unknown): Record<string, any> =>
  v && typeof v === "object" ? (v as Record<string, any>) : {};
function activityKey(event: GatewayEvent): string | null {
  const p = obj(event.payload),
    type = String(event.type);
  const turn = p.turn_id ?? event.admission_id ?? event.execution_generation ?? "";
  if (/^(reasoning|thinking)\./.test(type)) return `reasoning:${turn}`;
  const tool = p.tool_call_id ?? p.tool_id ?? p.id;
  return type.startsWith("tool.") && tool != null ? `tool:${turn}:${tool}` : null;
}
const activityText = (value: unknown): string =>
  typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value.map(activityText).join("")
      : value && typeof value === "object"
        ? activityText(obj(value).text ?? obj(value).content ?? obj(value).message ?? "")
        : "";
/** Keep one current card per reasoning stream/tool call, rather than every delta. */
export function appendActivity(blocks: GatewayEvent[], event: GatewayEvent): GatewayEvent[] {
  const key = activityKey(event);
  if (key !== null) {
    const index = blocks.findLastIndex((previous) => activityKey(previous) === key);
    if (index >= 0) {
      const previous = blocks[index];
      const payload = { ...obj(previous.payload), ...obj(event.payload) };
      if (key.startsWith("reasoning:"))
        payload.text = activityText(previous.payload) + activityText(event.payload);
      const next = blocks.slice();
      next[index] = { ...previous, ...event, payload };
      return next;
    }
  }
  return [...blocks, event];
}
/** The same list when there is nothing to put together, so that it is not saved again. */
export function compactActivity(events: GatewayEvent[]): GatewayEvent[] {
  const result: GatewayEvent[] = [];
  const positions = new Map<string, number>();
  for (const event of events) {
    const key = activityKey(event);
    if (key !== null) {
      const index = positions.get(key);
      if (index !== undefined) {
        const previous = result[index];
        const payload = { ...obj(previous.payload), ...obj(event.payload) };
        if (key.startsWith("reasoning:"))
          payload.text = activityText(previous.payload) + activityText(event.payload);
        result[index] = { ...previous, ...event, payload };
        continue;
      }
      positions.set(key, result.length);
    }
    result.push(event);
  }
  return result.length === events.length ? events : result;
}
export const emptyChat = (): ChatState => ({
  snapshot: null,
  messages: [],
  liveText: "",
  blocks: [],
  prompts: [],
  pending: [],
  usage: null,
  running: false,
  localMessages: [],
  partialUnavailable: false,
  cursor: undefined,
  transcriptIncomplete: false,
  transcriptSyncError: null,
});

export function userSubmissionId(value: unknown): unknown {
  const row = obj(value);
  return (
    row.submission_id ?? (row.role === "user" ? obj(row.display_metadata).submission_id : undefined)
  );
}
export function historyRowKey(value: unknown): string | undefined {
  const row = obj(value);
  if (row.row_id == null) return undefined;
  return `${row.row_kind === "compaction" ? "compaction" : "row"}:${row.row_id}`;
}

/** The messages that the chat shows. `archived` marks those of which Hermes has only a summary. */
export function historyRows({ display_messages: shown, messages }: Record<string, any>): unknown[] {
  const all: unknown[] = Array.isArray(messages) ? messages : [];
  if (!Array.isArray(shown)) return all;
  const archived = new Set(all.filter((row) => obj(row).archived).map((row) => obj(row).row_id));
  if (!archived.size) return shown;
  return shown.map((row) => (archived.has(obj(row).row_id) ? { ...row, archived: true } : row));
}
export function snapshotChat(
  snapshot: Snapshot,
  previous = emptyChat(),
  rebuild = false,
): ChatState {
  const s = obj(snapshot);
  const clearStream =
    rebuild ||
    !s.running ||
    (previous.snapshot !== null &&
      previous.snapshot.execution_generation !== snapshot.execution_generation);
  const rows = historyRows(s);
  // Transcript rows live in `chat.messages`; avoid duplicating them inside `chat.snapshot`
  // so SQLite persistence and memory stay ~2x smaller.
  const { display_messages: _dm, messages: _m, ...leanSnapshot } = s;
  const submissionIds = new Set<unknown>();
  const rowIds = new Set<unknown>();
  for (const row of rows) {
    const r = obj(row);
    const sub = userSubmissionId(r);
    if (sub !== undefined) submissionIds.add(sub);
    if (r.row_id != null) rowIds.add(r.row_id);
  }
  const localMessages = (previous.localMessages ?? []).filter(
    (local) =>
      !submissionIds.has(local.submission_id) && !local.row_ids?.some((rowId) => rowIds.has(rowId)),
  );
  return {
    ...previous,
    sessionUnavailable: false,
    cursor: undefined,
    transcriptIncomplete: false,
    transcriptSyncError: null,
    localMessages,
    snapshot: leanSnapshot as Snapshot,
    messages: rows,
    pending: Array.isArray(s.pending) ? s.pending : [],
    queueHeld: typeof s.queue_held === "boolean" ? s.queue_held : undefined,
    prompts: Array.isArray(s.prompts) ? withDeadlines(s.prompts, previous.prompts ?? []) : [],
    running: !!s.running,
    usage: obj(s.info).usage ?? previous.usage,
    ...(clearStream
      ? { liveText: "", blocks: [], partialUnavailable: false, moaStatus: null }
      : {}),
    // The events that ended it may be missing. While the change waits, Hermes asks again after this.
    modelNotice: previous.modelNotice?.dismissed ? previous.modelNotice : undefined,
  };
}
function nextFallbackId(existing: Array<{ id: string }>, prefix: string): string {
  let max = 0;
  const head = `${prefix}-`;
  for (const item of existing) {
    if (item.id.startsWith(head)) {
      const n = Number(item.id.slice(head.length));
      if (Number.isSafeInteger(n) && n > max) max = n;
    }
  }
  return `${prefix}-${max + 1}`;
}
export function reduceEvent(chat: ChatState, event: GatewayEvent): ChatState {
  const p = obj(event.payload),
    type = event.type as string;
  let next = { ...chat };
  const nextGen =
    typeof p.execution_generation === "number"
      ? p.execution_generation
      : typeof event.execution_generation === "number"
        ? event.execution_generation
        : undefined;
  if (next.snapshot && nextGen !== undefined && next.snapshot.execution_generation !== nextGen)
    next.snapshot = { ...next.snapshot, execution_generation: nextGen };
  if (type === "message.start")
    next = {
      ...next,
      running: true,
      liveText: "",
      blocks: [],
      partialUnavailable: false,
      moaStatus: null,
    };
  else if (type === "message.delta" && typeof p.text === "string") next.liveText += p.text;
  else if (type === "message.complete") {
    next.running = false;
    next.moaStatus = null;
    if (typeof p.text === "string") {
      next.liveText = "";
      next.messages = [
        ...next.messages,
        {
          role: "assistant",
          text: p.text,
          row_id: obj(p.persisted_turn).final_assistant_row_id ?? undefined,
        },
      ];
    }
    if (p.usage) next.usage = p.usage;
    const receipt = obj(p.persisted_turn);
    if (receipt.submission_id || event.admission_id)
      next.localMessages = (next.localMessages ?? []).map((x) =>
        x.submission_id === receipt.submission_id ||
        (event.admission_id && x.admission_id === event.admission_id)
          ? {
              ...x,
              row_ids: [
                ...(receipt.user_row_ids ?? []),
                ...(receipt.user_row_id != null ? [receipt.user_row_id] : []),
              ],
            }
          : x,
      );
    for (const id of new Set([receipt.submission_id, event.admission_id]))
      if (typeof id === "string")
        next = noteDelivery(next, id, "finished", {
          detail: p.status === "interrupted" ? STOPPED : p.status === "error" ? FAILED : undefined,
        });
  } else if (type === "session.replay_gap")
    next = { ...next, liveText: "", blocks: [], partialUnavailable: true, moaStatus: null };
  else if (type === "session.info") {
    if (next.snapshot)
      next.snapshot = { ...next.snapshot, info: { ...obj(next.snapshot.info), ...p } };
    if (typeof p.running === "boolean") next.running = p.running;
    if (Array.isArray(p.pending)) next.pending = p.pending;
    if (typeof p.queue_held === "boolean") next.queueHeld = p.queue_held;
    if (Array.isArray(p.prompts)) next.prompts = withDeadlines(p.prompts, next.prompts);
  } else if (type === "session.updated") next.modelNotice = modelNotice(next.modelNotice, p);
  else if (type === "session.usage") next.usage = p;
  else if (type === "approval.request" || type === "clarify.request")
    next.prompts = [
      ...next.prompts.filter((x) => obj(x).prompt_id !== p.prompt_id),
      ...withDeadlines([{ ...p, kind: type.split(".")[0] }], next.prompts),
    ];
  else if (["approval.settled", "approval.cancelled", "clarify.settled"].includes(type))
    next.prompts = next.prompts.filter((x) => obj(x).prompt_id !== p.prompt_id);
  else if (type === "tool.output_risk") {
    const toolId = String(p.tool_id ?? p.tool_call_id ?? p.id ?? "");
    const existing = next.riskAlerts ?? [];
    const alertId =
      toolId ||
      String(obj(event).sequence ?? obj(event).seq ?? p.id ?? nextFallbackId(existing, "risk"));
    const findings = Array.isArray(p.findings)
      ? p.findings.map((f) =>
          typeof f === "string" ? f : String(obj(f).message ?? obj(f).label ?? obj(f).pattern ?? f),
        )
      : [];
    const alert = {
      id: alertId,
      toolId,
      name: String(p.name ?? p.tool_name ?? "tool"),
      risk: String(p.risk ?? p.level ?? p.severity ?? "medium"),
      findings,
      redacted: Boolean(p.redacted),
    };
    const filtered = toolId ? existing.filter((a) => a.toolId !== toolId) : existing;
    next.riskAlerts = [...filtered, alert].slice(-20);
  } else if (type === "todo.updated") {
    const rawTodos = Array.isArray(p.todos) ? p.todos : Array.isArray(p.items) ? p.items : null;
    if (rawTodos !== null) {
      next.todos = rawTodos.map((item) => {
        if (typeof item === "string") {
          return { content: item, status: "pending" };
        }
        const row = obj(item);
        const content = String(row.content ?? row.title ?? row.text ?? row.task ?? "");
        const status = String(row.status ?? (row.completed || row.done ? "completed" : "pending"));
        return row.id != null ? { id: String(row.id), content, status } : { content, status };
      });
    }
  } else if (type === "review.summary") {
    if (typeof p.text === "string" && p.text.trim()) {
      const existing = next.reviewSummaries ?? [];
      const id = String(
        p.id ?? obj(event).sequence ?? obj(event).seq ?? nextFallbackId(existing, "review"),
      );
      next.reviewSummaries = [...existing, { id, text: p.text.trim() }].slice(-10);
    }
  } else if (type === "btw.complete" || type === "background.complete") {
    const rawText = p.text ?? p.answer ?? p.output ?? p.error ?? "";
    const text = typeof rawText === "string" ? rawText : String(rawText);
    const ok = typeof p.ok === "boolean" ? p.ok : !p.error;
    const kind: "btw" | "background" = type === "btw.complete" ? "btw" : "background";
    const existing = next.btwReplies ?? [];
    const id = String(
      p.id ??
        p.task_id ??
        p.request_id ??
        obj(event).sequence ??
        obj(event).seq ??
        nextFallbackId(existing, kind),
    );
    next.btwReplies = [...existing, { id, text, ok, kind }].slice(-10);
  } else if (type === "moa.phase" || type === "moa.progress" || type === "moa.aggregating") {
    const prev = next.moaStatus ?? {};
    const phase =
      typeof p.phase === "string"
        ? p.phase
        : typeof p.name === "string"
          ? p.name
          : type === "moa.aggregating"
            ? (prev.phase ?? "aggregating")
            : prev.phase;
    next.moaStatus = {
      ...prev,
      ...(phase !== undefined ? { phase } : {}),
      ...(typeof p.completed === "number" ? { completed: p.completed } : {}),
      ...(typeof p.total === "number" ? { total: p.total } : {}),
      ...(type === "moa.aggregating"
        ? { aggregating: typeof p.aggregating === "boolean" ? p.aggregating : true }
        : typeof p.aggregating === "boolean"
          ? { aggregating: p.aggregating }
          : {}),
    };
  } else if (
    /^(reasoning\.|thinking\.|tool\.|todo\.|status\.|subagent\.|message\.interim|error|notice)/.test(
      type,
    )
  )
    next.blocks = appendActivity(next.blocks, event);
  return next;
}
export const time = (v: unknown) =>
  typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) || Number(v) || 0 : 0;
export function mergeSessions(live: SessionRow[], stored: SessionRow[]): SessionRow[] {
  const rows = new Map<string, SessionRow>();
  for (const [source, entries] of [
    ["stored", stored],
    ["live", live],
  ] as const)
    for (const row of entries) {
      const id = String(row.resolved_id || row.session_id || row.id || "");
      if (id) {
        const previous = rows.get(id);
        rows.set(id, {
          ...previous,
          ...row,
          ...(row.pinned == null && previous?.pinned != null ? { pinned: previous.pinned } : {}),
          id,
          is_live: source === "live",
        });
      }
    }
  return sortSessionRows([...rows.values()]);
}
export function sortSessionRows(rows: SessionRow[]): SessionRow[] {
  return rows
    .map((row) => ({ row, activeAt: time(row.last_active_at) }))
    .sort(
      (a, b) =>
        Number(!!b.row.is_live) - Number(!!a.row.is_live) ||
        Number(!!b.row.pinned) - Number(!!a.row.pinned) ||
        Number(!!b.row.running) - Number(!!a.row.running) ||
        b.activeAt - a.activeAt,
    )
    .map((entry) => entry.row);
}
