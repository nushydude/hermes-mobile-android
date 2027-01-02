import { describeError } from "../components/describeError";
import { useSyncExternalStore } from "react";
import { appManager } from "./index";
import { readAgentRequest, type AgentRequest } from "../components/agentRequest";
import { MAX_APPROVAL_SESSIONS } from "../components/alertCoverage";

export interface FleetRosterCounts {
  subagents: number;
  processes: number;
}

export interface SessionCoverageEntry {
  lastCheckedAt: number | null;
  status: "ok" | "error" | "unchecked";
  error?: string;
  pendingCount: number;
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
  questions?: AgentRequest["questions"];
  facts?: AgentRequest["facts"];
  change?: AgentRequest["change"];
  jobs?: AgentRequest["jobs"];
  execution_generation?: number;
  origin?: string;
  source?: "canonical" | "legacy";
  verified?: boolean;
  stale?: boolean;
  lastCheckedAt?: number | null;
}

export interface UnwatchedApprovals {
  /** Running chats that send the app no live events. */
  running: string[];
  /** The approvals of each of those chats that this check asked about and that answered. */
  answers: Array<{ sessionId: string; title: string; approvals: FleetApprovalItem[] }>;
}

export interface FleetState {
  roster: Record<string, FleetRosterCounts>;
  delegationPaused: boolean;
  activeSubagents: number;
  activeProcesses: number;
  maxConcurrent: number | null;
  pendingApprovals: FleetApprovalItem[];
  sessionCoverage: Record<string, SessionCoverageEntry>;
  checkedCount: number;
  totalEligibleCount: number;
  failedSessionIds: string[];
  partialCoverage: boolean;
  rosterFailed?: boolean;
  lastRefreshAt: number | null;
  approvalDiscoverySupported: boolean | null;
  refreshing: boolean;
  lastUpdatedAt: number | null;
  error: string | null;
}

const MAX_RECEIVED_ACK_KEYS = 500;
const MAX_APPROVAL_CONCURRENCY = 4;

function initialState(): FleetState {
  return {
    roster: {},
    delegationPaused: false,
    activeSubagents: 0,
    activeProcesses: 0,
    maxConcurrent: null,
    pendingApprovals: [],
    sessionCoverage: {},
    checkedCount: 0,
    totalEligibleCount: 0,
    failedSessionIds: [],
    partialCoverage: false,
    rosterFailed: false,
    lastRefreshAt: null,
    approvalDiscoverySupported: null,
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

function configuredOrigin(): string | undefined {
  const fn = (appManager as { getConfiguredOrigin?: () => string }).getConfiguredOrigin;
  if (typeof fn !== "function") return undefined;
  const origin = fn().trim();
  return origin.length > 0 ? origin : undefined;
}

function isUnsupportedRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === -32601) return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /method not found|-32601/i.test(message);
}

const errorMessage = (error: unknown, fallback = "Unable to refresh fleet status") =>
  describeError(error, fallback);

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

function parseApprovals(
  raw: unknown,
  fallbackSessionId?: string,
  origin?: string,
  checkedAt?: number | null,
): FleetApprovalItem[] {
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

    const { kind, questions, facts, change, jobs } = readAgentRequest(row);
    const item: FleetApprovalItem = {
      session_id: sessionId,
      prompt_id: promptId,
      kind,
      source: "legacy",
      verified: false,
      stale: false,
    };

    if (origin) item.origin = origin;
    if (checkedAt !== undefined) item.lastCheckedAt = checkedAt;

    const command = optionalString(row.command);
    if (command !== undefined) item.command = command;

    const description = optionalString(row.description);
    if (description !== undefined) item.description = description;

    const question = optionalString(row.question);
    if (question !== undefined) item.question = question;

    if (Array.isArray(row.choices)) item.choices = row.choices;
    if (typeof row.multi_select === "boolean") item.multi_select = row.multi_select;

    if (questions) item.questions = questions;
    if (facts) item.facts = facts;
    if (change) item.change = change;
    if (jobs) item.jobs = jobs;

    if (
      typeof row.execution_generation === "number" &&
      Number.isSafeInteger(row.execution_generation) &&
      row.execution_generation >= 0
    ) {
      item.execution_generation = row.execution_generation;
    }

    items.push(item);
  }
  return items;
}

function collectEligibleSessionIds(roster: Record<string, FleetRosterCounts>): string[] {
  const eligible: string[] = [];
  const seen = new Set<string>();
  const add = (rawId: unknown) => {
    const sid = typeof rawId === "string" ? rawId.trim() : "";
    if (!sid || sid.startsWith("creating:") || seen.has(sid)) return;
    seen.add(sid);
    eligible.push(sid);
  };

  const appSessions = appManager.getState().sessions;
  for (const session of appSessions) {
    if (session && (session.is_live || session.running)) {
      add(session.id);
    }
  }
  for (const sid of Object.keys(roster)) {
    add(sid);
  }
  return eligible;
}

function selectRotatingBatch(
  eligibleIds: readonly string[],
  offset: number,
): {
  batch: string[];
  nextOffset: number;
} {
  const total = eligibleIds.length;
  if (total === 0) return { batch: [], nextOffset: 0 };
  if (total <= MAX_APPROVAL_SESSIONS) {
    return { batch: [...eligibleIds], nextOffset: 0 };
  }
  const start = ((offset % total) + total) % total;
  const batch: string[] = [];
  for (let i = 0; i < MAX_APPROVAL_SESSIONS; i++) {
    batch.push(eligibleIds[(start + i) % total]);
  }
  return {
    batch,
    nextOffset: (start + MAX_APPROVAL_SESSIONS) % total,
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const idx = nextIndex++;
        results[idx] = await worker(items[idx], idx);
      }
    }),
  );
  return results;
}

let state: FleetState = initialState();
let activeRefresh: object | null = null;
let rotationCursor = 0;
let unwatchedCursor = 0;
const receivedApprovals = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setState(next: FleetState) {
  state = next;
  emit();
}

function summarizeCoverage(
  eligibleIds: readonly string[],
  coverage: Record<string, SessionCoverageEntry>,
  extraPartial: boolean,
  discoverySupported: boolean | null,
): {
  checkedCount: number;
  totalEligibleCount: number;
  failedSessionIds: string[];
  partialCoverage: boolean;
} {
  let checkedCount = 0;
  const failedSessionIds: string[] = [];
  for (const sid of eligibleIds) {
    const entry = coverage[sid];
    if (entry?.status === "ok") checkedCount++;
    else if (entry?.status === "error") failedSessionIds.push(sid);
  }
  const totalEligibleCount = eligibleIds.length;
  const partialCoverage =
    extraPartial ||
    failedSessionIds.length > 0 ||
    checkedCount < totalEligibleCount ||
    (totalEligibleCount > 0 && discoverySupported === false);
  return {
    checkedCount,
    totalEligibleCount,
    failedSessionIds,
    partialCoverage,
  };
}

function groupApprovalsBySession(
  items: readonly FleetApprovalItem[],
): Map<string, FleetApprovalItem[]> {
  const grouped = new Map<string, FleetApprovalItem[]>();
  for (const item of items) {
    const list = grouped.get(item.session_id);
    if (list) list.push(item);
    else grouped.set(item.session_id, [item]);
  }
  return grouped;
}

async function queryApprovalBatch(
  batchIds: readonly string[],
): Promise<Array<PromiseSettledResult<unknown>>> {
  return mapWithConcurrency(batchIds, MAX_APPROVAL_CONCURRENCY, async (sid) => {
    try {
      const value = await appManager.request<unknown>("approval.pending", { session_id: sid });
      return { status: "fulfilled" as const, value };
    } catch (reason) {
      return { status: "rejected" as const, reason };
    }
  });
}

function reconcileApprovalResults(params: {
  eligibleIds: readonly string[];
  prevCoverage: Record<string, SessionCoverageEntry>;
  prevApprovals: readonly FleetApprovalItem[];
  queriedResults: ReadonlyMap<string, PromiseSettledResult<unknown>>;
  initialDiscoverySupported: boolean | null;
  origin: string | undefined;
  now: number;
}): {
  nextCoverage: Record<string, SessionCoverageEntry>;
  nextPendingApprovals: FleetApprovalItem[];
  nextDiscoverySupported: boolean | null;
  errors: string[];
  succeededCount: number;
} {
  const prevBySession = groupApprovalsBySession(params.prevApprovals);
  const nextCoverage: Record<string, SessionCoverageEntry> = {};
  const nextPendingApprovals: FleetApprovalItem[] = [];
  const seenApprovals = new Set<string>();
  const errors: string[] = [];
  let nextDiscoverySupported = params.initialDiscoverySupported;
  let succeededCount = 0;

  const pushUniqueItems = (items: readonly FleetApprovalItem[]) => {
    for (const item of items) {
      const key = `${item.session_id}\0${item.prompt_id}`;
      if (seenApprovals.has(key)) continue;
      seenApprovals.add(key);
      nextPendingApprovals.push(item);
    }
  };

  for (const sid of params.eligibleIds) {
    const priorEntry = params.prevCoverage[sid];
    const priorItems = prevBySession.get(sid) ?? [];
    const res = params.queriedResults.get(sid);

    if (!res) {
      if (nextDiscoverySupported === false) {
        const staleItems = priorItems.map((item) => ({ ...item, stale: true }));
        pushUniqueItems(staleItems);
        nextCoverage[sid] = {
          lastCheckedAt: priorEntry?.lastCheckedAt ?? null,
          status: "unchecked",
          error: "This gateway cannot list the requests of all chats",
          pendingCount: staleItems.length,
        };
      } else if (priorEntry) {
        pushUniqueItems(priorItems);
        nextCoverage[sid] = priorEntry;
      } else {
        nextCoverage[sid] = {
          lastCheckedAt: null,
          status: "unchecked",
          pendingCount: 0,
        };
      }
      continue;
    }

    if (res.status === "fulfilled") {
      succeededCount++;
      nextDiscoverySupported = true;
      const parsedItems = parseApprovals(res.value, sid, params.origin, params.now);
      pushUniqueItems(parsedItems);
      nextCoverage[sid] = {
        lastCheckedAt: params.now,
        status: "ok",
        pendingCount: parsedItems.length,
      };
    } else if (isUnsupportedRpcError(res.reason)) {
      nextDiscoverySupported = false;
      const staleItems = priorItems.map((item) => ({ ...item, stale: true }));
      pushUniqueItems(staleItems);
      nextCoverage[sid] = {
        lastCheckedAt: priorEntry?.lastCheckedAt ?? null,
        status: "unchecked",
        error: "This gateway cannot list the requests of all chats",
        pendingCount: staleItems.length,
      };
    } else {
      const msg = errorMessage(res.reason);
      errors.push(msg);
      const staleItems = priorItems.map((item) => ({ ...item, stale: true }));
      pushUniqueItems(staleItems);
      nextCoverage[sid] = {
        lastCheckedAt: priorEntry?.lastCheckedAt ?? null,
        status: "error",
        error: msg,
        pendingCount: staleItems.length,
      };
    }
  }

  return {
    nextCoverage,
    nextPendingApprovals,
    nextDiscoverySupported,
    errors,
    succeededCount,
  };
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

    let succeededCount = 0;
    let rosterFailed = false;
    const errors: string[] = [];

    let rosterSubagents: number | null = null;
    if (rosterResult.status === "fulfilled") {
      succeededCount++;
      const parsed = parseRoster(rosterResult.value);
      nextRoster = parsed.roster;
      rosterSubagents = parsed.subagents;
      nextActiveProcesses = parsed.processes;
    } else if (!isUnsupportedRpcError(rosterResult.reason)) {
      rosterFailed = true;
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

    const eligibleIds = collectEligibleSessionIds(nextRoster);
    const queriedResults = new Map<string, PromiseSettledResult<unknown>>();

    if (eligibleIds.length > 0 && state.approvalDiscoverySupported !== false) {
      const { batch, nextOffset } = selectRotatingBatch(eligibleIds, rotationCursor);
      rotationCursor = nextOffset;
      const results = await queryApprovalBatch(batch);

      if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== flight) return;

      for (let i = 0; i < batch.length; i++) {
        queriedResults.set(batch[i], results[i]);
      }
    } else if (eligibleIds.length === 0) {
      rotationCursor = 0;
    }

    const now = Date.now();
    const reconciled = reconcileApprovalResults({
      eligibleIds,
      prevCoverage: state.sessionCoverage,
      prevApprovals: state.pendingApprovals,
      queriedResults,
      initialDiscoverySupported: state.approvalDiscoverySupported,
      origin: configuredOrigin(),
      now,
    });
    succeededCount += reconciled.succeededCount;
    errors.push(...reconciled.errors);

    const summary = summarizeCoverage(
      eligibleIds,
      reconciled.nextCoverage,
      rosterFailed,
      reconciled.nextDiscoverySupported,
    );

    activeRefresh = null;

    setState({
      roster: nextRoster,
      delegationPaused: nextDelegationPaused,
      activeSubagents: nextActiveSubagents,
      activeProcesses: nextActiveProcesses,
      maxConcurrent: nextMaxConcurrent,
      pendingApprovals: reconciled.nextPendingApprovals,
      sessionCoverage: reconciled.nextCoverage,
      checkedCount: summary.checkedCount,
      totalEligibleCount: summary.totalEligibleCount,
      failedSessionIds: summary.failedSessionIds,
      partialCoverage: summary.partialCoverage,
      rosterFailed,
      lastRefreshAt: now,
      approvalDiscoverySupported: reconciled.nextDiscoverySupported,
      refreshing: false,
      lastUpdatedAt: succeededCount > 0 ? now : state.lastUpdatedAt,
      error: errors.length > 0 ? errors[0] : null,
    });
  },

  async retrySessions(sessionIds: readonly string[], epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== null) return;

    const eligibleIds = collectEligibleSessionIds(state.roster);
    const eligibleSet = new Set(eligibleIds);
    const targets: string[] = [];
    const seenTargets = new Set<string>();
    for (const rawId of sessionIds) {
      const sid = typeof rawId === "string" ? rawId.trim() : "";
      if (!sid || !eligibleSet.has(sid) || seenTargets.has(sid)) continue;
      seenTargets.add(sid);
      targets.push(sid);
      if (targets.length >= MAX_APPROVAL_SESSIONS) break;
    }

    if (targets.length === 0 || state.approvalDiscoverySupported === false) {
      return;
    }

    const flight = {};
    activeRefresh = flight;
    setState({ ...state, refreshing: true });

    const results = await queryApprovalBatch(targets);
    if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== flight) return;

    const now = Date.now();
    const queriedResults = new Map<string, PromiseSettledResult<unknown>>();
    for (let i = 0; i < targets.length; i++) {
      queriedResults.set(targets[i], results[i]);
    }

    const reconciled = reconcileApprovalResults({
      eligibleIds,
      prevCoverage: state.sessionCoverage,
      prevApprovals: state.pendingApprovals,
      queriedResults,
      initialDiscoverySupported: state.approvalDiscoverySupported,
      origin: configuredOrigin(),
      now,
    });

    const preserveRosterFailed = state.rosterFailed === true;
    const summary = summarizeCoverage(
      eligibleIds,
      reconciled.nextCoverage,
      preserveRosterFailed,
      reconciled.nextDiscoverySupported,
    );
    const remainingError =
      reconciled.errors[0] ??
      (summary.failedSessionIds.length > 0
        ? (reconciled.nextCoverage[summary.failedSessionIds[0]]?.error ??
          "Could not check the chats")
        : preserveRosterFailed
          ? state.error
          : null);

    activeRefresh = null;

    setState({
      ...state,
      pendingApprovals: reconciled.nextPendingApprovals,
      sessionCoverage: reconciled.nextCoverage,
      checkedCount: summary.checkedCount,
      totalEligibleCount: summary.totalEligibleCount,
      failedSessionIds: summary.failedSessionIds,
      partialCoverage: summary.partialCoverage,
      rosterFailed: preserveRosterFailed,
      lastRefreshAt: now,
      approvalDiscoverySupported: reconciled.nextDiscoverySupported,
      refreshing: false,
      lastUpdatedAt: reconciled.succeededCount > 0 ? now : state.lastUpdatedAt,
      error: remainingError,
    });
  },

  /**
   * Look for approvals in running chats that send the app no live events. One call makes one list
   * request and at most MAX_APPROVAL_SESSIONS approval requests. With more chats, the next call
   * continues where this one stopped.
   */
  async findUnwatchedApprovals(epoch: number): Promise<UnwatchedApprovals | null> {
    if (appManager.getEndpointEpoch() !== epoch || state.approvalDiscoverySupported === false)
      return null;
    const rows = (await appManager.listUnwatchedRunning()).sort((a, b) => (a.id < b.id ? -1 : 1));
    if (appManager.getEndpointEpoch() !== epoch) return null;
    const running = rows.map((row) => row.id);
    const { batch, nextOffset } = selectRotatingBatch(running, unwatchedCursor);
    const results = await queryApprovalBatch(batch);
    if (appManager.getEndpointEpoch() !== epoch) return null;
    unwatchedCursor = nextOffset;
    if (results.some((r) => r.status === "rejected" && isUnsupportedRpcError(r.reason))) {
      setState({ ...state, approvalDiscoverySupported: false });
      return null;
    }
    return {
      running,
      answers: batch.flatMap((sessionId, i) => {
        const result = results[i];
        // A reply without a list is no answer. Reading it as "none" would clear a valid alert.
        if (result.status === "rejected") return [];
        if (!Array.isArray((result.value as { approvals?: unknown } | null)?.approvals)) return [];
        const title = rows.find((row) => row.id === sessionId)?.title ?? "";
        return [{ sessionId, title, approvals: parseApprovals(result.value, sessionId) }];
      }),
    };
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
    rotationCursor = 0;
    unwatchedCursor = 0;
    receivedApprovals.clear();
    setState(initialState());
  },
};

export function useFleetStore(): FleetState {
  return useSyncExternalStore(fleetStore.subscribe, fleetStore.getSnapshot, fleetStore.getSnapshot);
}
