import { useSyncExternalStore } from "react";
import { appManager } from "./index";

export interface FleetRosterCounts {
  subagents: number;
  processes: number;
}

export interface FleetApprovalItem {
  session_id: string;
  prompt_id: string;
  kind: "approval" | "clarify";
  command?: string;
  description?: string;
  question?: string;
  choices?: unknown[];
  multi_select?: boolean;
  questions?: Array<{ id?: string; question: string; choices?: unknown[]; locked?: boolean }>;
  execution_generation?: number;
}

export interface FleetState {
  roster: Record<string, FleetRosterCounts>;
  delegationPaused: boolean;
  activeSubagents: number;
  activeProcesses: number;
  maxConcurrent: number | null;
  pendingApprovals: FleetApprovalItem[];
  refreshing: boolean;
  lastUpdatedAt: number | null;
  error: string | null;
}

const MAX_RECEIVED_ACK_KEYS = 500;
const MAX_APPROVAL_SESSIONS = 12;

function initialState(): FleetState {
  return {
    roster: {},
    delegationPaused: false,
    activeSubagents: 0,
    activeProcesses: 0,
    maxConcurrent: null,
    pendingApprovals: [],
    refreshing: false,
    lastUpdatedAt: null,
    error: null,
  };
}

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isUnsupportedRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === -32601) return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /method not found|-32601/i.test(message);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (
    error &&
    typeof error === "object" &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return "Unable to refresh fleet status";
}

function parseRoster(raw: unknown): {
  roster: Record<string, FleetRosterCounts>;
  subagents: number;
  processes: number;
} {
  const roster: Record<string, FleetRosterCounts> = {};
  let totalSubagents = 0;
  let totalProcesses = 0;
  const entries =
    raw && typeof raw === "object" && Array.isArray((raw as { sessions?: unknown }).sessions)
      ? (raw as { sessions: unknown[] }).sessions
      : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const sessionId = typeof row.session_id === "string" ? row.session_id.trim() : "";
    if (!sessionId) continue;
    const subagents = nonNegativeInt(row.subagents);
    const processes = nonNegativeInt(row.processes ?? row.background);
    roster[sessionId] = { subagents, processes };
    totalSubagents += subagents;
    totalProcesses += processes;
  }
  return { roster, subagents: totalSubagents, processes: totalProcesses };
}

function parseApprovals(raw: unknown, fallbackSessionId?: string): FleetApprovalItem[] {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as { approvals?: unknown }).approvals)
      ? (raw as { approvals: unknown[] }).approvals
      : [];
  const fallbackSid = typeof fallbackSessionId === "string" ? fallbackSessionId.trim() : "";
  const items: FleetApprovalItem[] = [];
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const rawSessionId = typeof row.session_id === "string" ? row.session_id.trim() : "";
    const sessionId = rawSessionId || fallbackSid;
    const promptIdRaw = row.prompt_id ?? row.request_id;
    const promptId = typeof promptIdRaw === "string" ? promptIdRaw.trim() : "";
    if (!sessionId || !promptId) continue;

    const item: FleetApprovalItem = {
      session_id: sessionId,
      prompt_id: promptId,
      kind: row.kind === "clarify" ? "clarify" : "approval",
    };

    const command = optionalString(row.command);
    if (command !== undefined) item.command = command;

    const description = optionalString(row.description);
    if (description !== undefined) item.description = description;

    const question = optionalString(row.question);
    if (question !== undefined) item.question = question;

    if (Array.isArray(row.choices)) item.choices = row.choices;
    if (typeof row.multi_select === "boolean") item.multi_select = row.multi_select;

    if (Array.isArray(row.questions)) {
      const questions: NonNullable<FleetApprovalItem["questions"]> = [];
      for (const q of row.questions) {
        if (!q || typeof q !== "object" || Array.isArray(q)) continue;
        const qRow = q as Record<string, unknown>;
        if (typeof qRow.question !== "string") continue;
        const parsedQ: NonNullable<FleetApprovalItem["questions"]>[number] = {
          question: qRow.question,
        };
        if (typeof qRow.id === "string") parsedQ.id = qRow.id;
        if (Array.isArray(qRow.choices)) parsedQ.choices = qRow.choices;
        if (typeof qRow.locked === "boolean") parsedQ.locked = qRow.locked;
        questions.push(parsedQ);
      }
      if (questions.length > 0) item.questions = questions;
    }

    if (typeof row.execution_generation === "number" && Number.isFinite(row.execution_generation)) {
      item.execution_generation = row.execution_generation;
    }

    items.push(item);
  }
  return items;
}

let state: FleetState = initialState();
let activeRefresh: object | null = null;
const receivedApprovals = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setState(next: FleetState) {
  state = next;
  emit();
}

export const fleetStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): FleetState {
    return state;
  },

  async refresh(epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch) return;

    const flight = {};
    activeRefresh = flight;
    setState({ ...state, refreshing: true });

    const [rosterResult, delegationResult] = await Promise.allSettled([
      appManager.request<unknown>("subagent.roster", {}),
      appManager.request<unknown>("delegation.status", {}),
    ]);

    if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== flight) return;

    let nextRoster = state.roster;
    let nextDelegationPaused = state.delegationPaused;
    let nextActiveSubagents = state.activeSubagents;
    let nextActiveProcesses = state.activeProcesses;
    let nextMaxConcurrent = state.maxConcurrent;
    let nextPendingApprovals = state.pendingApprovals;

    let succeededCount = 0;
    const errors: string[] = [];

    let rosterSubagents: number | null = null;
    if (rosterResult.status === "fulfilled") {
      succeededCount++;
      const parsed = parseRoster(rosterResult.value);
      nextRoster = parsed.roster;
      rosterSubagents = parsed.subagents;
      nextActiveProcesses = parsed.processes;
    } else if (!isUnsupportedRpcError(rosterResult.reason)) {
      errors.push(errorMessage(rosterResult.reason));
    }

    let statusActiveSubagents: number | null = null;
    if (delegationResult.status === "fulfilled") {
      succeededCount++;
      const raw = delegationResult.value as Record<string, unknown> | null | undefined;
      if (raw && typeof raw === "object") {
        if (typeof raw.paused === "boolean") nextDelegationPaused = raw.paused;
        if (
          typeof raw.max_concurrent_children === "number" &&
          Number.isFinite(raw.max_concurrent_children)
        ) {
          nextMaxConcurrent = raw.max_concurrent_children;
        }
        if (Array.isArray(raw.active)) {
          statusActiveSubagents = raw.active.length;
        }
      }
    } else if (!isUnsupportedRpcError(delegationResult.reason)) {
      errors.push(errorMessage(delegationResult.reason));
    }

    if (rosterSubagents !== null && statusActiveSubagents !== null) {
      nextActiveSubagents = Math.max(rosterSubagents, statusActiveSubagents);
    } else if (rosterSubagents !== null) {
      nextActiveSubagents = rosterSubagents;
    } else if (statusActiveSubagents !== null) {
      nextActiveSubagents = statusActiveSubagents;
    }

    const approvalSessionIds: string[] = [];
    const seenSessionIds = new Set<string>();
    const addSessionId = (rawId: unknown) => {
      if (approvalSessionIds.length >= MAX_APPROVAL_SESSIONS) return;
      const sid = typeof rawId === "string" ? rawId.trim() : "";
      if (!sid || sid.startsWith("creating:") || seenSessionIds.has(sid)) return;
      seenSessionIds.add(sid);
      approvalSessionIds.push(sid);
    };

    const appSessions = appManager.getState().sessions;
    for (const session of appSessions) {
      if (session && (session.is_live || session.running)) {
        addSessionId(session.id);
      }
    }
    for (const sid of Object.keys(nextRoster)) {
      addSessionId(sid);
    }

    if (approvalSessionIds.length > 0) {
      const approvalResults = await Promise.allSettled(
        approvalSessionIds.map((sid) =>
          appManager.request<unknown>("approval.pending", { session_id: sid }),
        ),
      );

      if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== flight) return;

      let approvalsSucceeded = 0;
      const collectedApprovals: FleetApprovalItem[] = [];
      const seenApprovals = new Set<string>();

      for (let i = 0; i < approvalResults.length; i++) {
        const res = approvalResults[i];
        const sid = approvalSessionIds[i];
        if (res.status === "fulfilled") {
          approvalsSucceeded++;
          succeededCount++;
          for (const item of parseApprovals(res.value, sid)) {
            const key = `${item.session_id}\0${item.prompt_id}`;
            if (seenApprovals.has(key)) continue;
            seenApprovals.add(key);
            collectedApprovals.push(item);
          }
        } else if (!isUnsupportedRpcError(res.reason)) {
          errors.push(errorMessage(res.reason));
        }
      }

      if (approvalsSucceeded > 0) {
        nextPendingApprovals = collectedApprovals;
      }
    } else if (succeededCount > 0) {
      nextPendingApprovals = [];
    }

    activeRefresh = null;

    setState({
      roster: nextRoster,
      delegationPaused: nextDelegationPaused,
      activeSubagents: nextActiveSubagents,
      activeProcesses: nextActiveProcesses,
      maxConcurrent: nextMaxConcurrent,
      pendingApprovals: nextPendingApprovals,
      refreshing: false,
      lastUpdatedAt: succeededCount > 0 ? Date.now() : state.lastUpdatedAt,
      error: succeededCount === 0 && errors.length > 0 ? errors[0] : null,
    });
  },

  async toggleDelegationPause(paused: boolean, epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch) return;
    const result = await appManager.request<{ paused?: boolean }>("delegation.pause", { paused });
    if (appManager.getEndpointEpoch() !== epoch) return;
    const nextPaused = typeof result?.paused === "boolean" ? result.paused : paused;
    setState({
      ...state,
      delegationPaused: nextPaused,
      error: null,
    });
  },

  markApprovalReceived(sessionId: string, requestId: string, epoch: number): void {
    const sid = sessionId.trim();
    const rid = requestId.trim();
    if (!sid || !rid || appManager.getEndpointEpoch() !== epoch) return;

    const key = `${epoch}\0${sid}\0${rid}`;
    if (receivedApprovals.has(key)) return;
    if (receivedApprovals.size >= MAX_RECEIVED_ACK_KEYS) {
      const oldest = receivedApprovals.values().next().value;
      if (oldest !== undefined) receivedApprovals.delete(oldest);
    }
    receivedApprovals.add(key);

    void appManager
      .request("approval.received", { session_id: sid, request_id: rid })
      .catch(() => {});
  },

  reset(): void {
    activeRefresh = null;
    receivedApprovals.clear();
    setState(initialState());
  },
};

export function useFleetStore(): FleetState {
  return useSyncExternalStore(fleetStore.subscribe, fleetStore.getSnapshot, fleetStore.getSnapshot);
}
