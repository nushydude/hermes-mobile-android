import type { AppState, ChatState } from "../types";

export interface MonitorPulse {
  title: string;
  body: string;
  urgentCount: number;
  runningCount: number;
}

export interface MonitorPulseOptions {
  showTitles?: boolean;
  attentionCount?: number;
}

const TERMINAL_TOOL_TYPE =
  /(complete|completed|result|error|failed|cancel|cancelled|output_risk)$/i;

function cleanLabel(value: unknown, limit: number): string {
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

function sessionTitleFor(
  state: Pick<AppState, "sessions" | "chats">,
  sessionId: string | null,
): string {
  if (!sessionId) return "";
  const rowTitle = state.sessions.find((row) => row.id === sessionId)?.title;
  const info = state.chats[sessionId]?.snapshot?.info;
  const snapshotTitle =
    info && typeof info === "object" && "title" in info
      ? (info as { title?: unknown }).title
      : undefined;
  return cleanLabel(rowTitle || snapshotTitle, 60);
}

/** Extract only the tool name from the latest in-flight tool block; never arguments or output. */
function latestRunningTool(chat: ChatState | undefined): string {
  if (!chat || !Array.isArray(chat.blocks)) return "";
  for (let i = chat.blocks.length - 1; i >= 0; i -= 1) {
    const event = chat.blocks[i];
    const type = typeof event?.type === "string" ? event.type : "";
    if (!type.startsWith("tool.") || TERMINAL_TOOL_TYPE.test(type)) continue;
    const payload =
      event.payload && typeof event.payload === "object"
        ? (event.payload as Record<string, unknown>)
        : null;
    if (!payload) continue;
    const rawName =
      typeof payload.name === "string"
        ? payload.name
        : typeof payload.tool_name === "string"
          ? payload.tool_name
          : typeof payload.tool === "string"
            ? payload.tool
            : "";
    const tool = cleanLabel(rawName, 40);
    if (tool) return tool;
  }
  return "";
}

export const needYou = (count: number) => `${count} ${count === 1 ? "needs" : "need"} you`;

function formatAnonymousCounts(urgentCount: number, runningCount: number): string {
  const parts: string[] = [];
  if (urgentCount > 0) parts.push(`${urgentCount} waiting`);
  if (runningCount > 0) parts.push(`${runningCount} running`);
  return parts.join(" · ");
}

export function formatMonitorPulse(
  state: Pick<AppState, "connection" | "sessions" | "chats"> &
    Partial<Pick<AppState, "secureRequest" | "secureWaiting">>,
  options?: MonitorPulseOptions,
): MonitorPulse {
  const showTitles = options?.showTitles !== false;
  const runningIds = new Set<string>();
  for (const row of state.sessions) {
    if (row?.id && row.running === true) runningIds.add(row.id);
  }
  for (const [id, chat] of Object.entries(state.chats)) {
    if (chat?.running === true) runningIds.add(id);
  }
  const runningCount = runningIds.size;

  // A password, secret or code request also waits for the owner.
  let chatUrgentCount = state.secureRequest ? 1 + (state.secureWaiting ?? 0) : 0;
  for (const chat of Object.values(state.chats)) {
    if (Array.isArray(chat?.prompts)) chatUrgentCount += chat.prompts.length;
  }
  const urgentCount =
    typeof options?.attentionCount === "number" && Number.isFinite(options.attentionCount)
      ? Math.max(chatUrgentCount, Math.max(0, Math.floor(options.attentionCount)))
      : chatUrgentCount;

  let firstWaitingId: string | null = null;
  for (const row of state.sessions) {
    const chat = state.chats[row.id];
    if (Array.isArray(chat?.prompts) && chat.prompts.length > 0) {
      firstWaitingId = row.id;
      break;
    }
  }
  if (!firstWaitingId) {
    for (const [id, chat] of Object.entries(state.chats)) {
      if (Array.isArray(chat?.prompts) && chat.prompts.length > 0) {
        firstWaitingId = id;
        break;
      }
    }
  }

  if (state.connection !== "ready") {
    const title =
      state.connection === "reconnecting"
        ? "Hermes · Reconnecting…"
        : state.connection === "connecting"
          ? "Hermes · Connecting…"
          : "Hermes · Offline";
    const base =
      state.connection === "reconnecting"
        ? "Reconnecting to Hermes"
        : state.connection === "connecting"
          ? "Connecting to Hermes"
          : state.connection === "auth-failed"
            ? "Authentication required"
            : state.connection === "refused"
              ? "Connection refused, trying again"
              : state.connection === "incompatible"
                ? "Gateway update required"
                : "Waiting for connection";
    if (!showTitles) {
      const anon = formatAnonymousCounts(urgentCount, runningCount);
      return {
        title,
        body: anon ? `${base} · ${anon}` : base,
        urgentCount,
        runningCount,
      };
    }
    const counts: string[] = [];
    if (urgentCount > 0) counts.push(needYou(urgentCount));
    if (runningCount > 0) counts.push(`${runningCount} running`);
    return {
      title,
      body: counts.length > 0 ? `${base} · ${counts.join(" · ")}` : base,
      urgentCount,
      runningCount,
    };
  }

  if (urgentCount > 0) {
    const title =
      runningCount > 0
        ? `Hermes · ${needYou(urgentCount)} · ${runningCount} running`
        : `Hermes · ${needYou(urgentCount)}`;
    if (!showTitles) {
      return {
        title,
        body: formatAnonymousCounts(urgentCount, runningCount),
        urgentCount,
        runningCount,
      };
    }
    const sessionTitle = sessionTitleFor(state, firstWaitingId);
    const body = sessionTitle
      ? `${sessionTitle} · Waiting for your approval or answer.`
      : "Waiting for your approval or answer.";
    return { title, body, urgentCount, runningCount };
  }

  if (runningCount > 0) {
    const title = `Hermes · ${runningCount} running`;
    if (!showTitles) {
      return {
        title,
        body: formatAnonymousCounts(0, runningCount),
        urgentCount,
        runningCount,
      };
    }
    const orderedRunning = Array.from(runningIds);
    const primaryId =
      orderedRunning.find((id) => latestRunningTool(state.chats[id])) ?? orderedRunning[0] ?? null;
    const sessionTitle = sessionTitleFor(state, primaryId);
    const toolName = primaryId ? latestRunningTool(state.chats[primaryId]) : "";
    let body = "Active turn in progress";
    if (sessionTitle && toolName) body = `${sessionTitle} · running ${toolName}`;
    else if (sessionTitle) body = `${sessionTitle} · Active turn in progress`;
    else if (toolName) body = `Running ${toolName}`;
    return { title, body, urgentCount, runningCount };
  }

  return {
    title: "Hermes · Connected",
    body: showTitles ? "Monitoring for approvals and updates" : "Connected and idle",
    urgentCount,
    runningCount,
  };
}
