import { describeError } from "../components/describeError";
import { useSyncExternalStore } from "react";
import { CHAT_USAGE_LIMIT, parseChatUsage, type ChatUsage } from "./chatUsage";
import { appManager } from "./index";

export interface OpsCronJob {
  jobId: string;
  name: string;
  schedule: string;
  enabled: boolean;
  state?: string;
  promptPreview?: string;
  nextRunAt?: string;
  lastRunAt?: string;
  lastStatus?: string;
  lastError?: string;
}

export interface OpsProcess {
  id: string;
  sessionId: string;
  sessionTitle?: string;
  command: string;
  pid: number | null;
  status: string;
  cwd?: string;
  uptimeSeconds: number | null;
  outputPreview?: string;
  exitCode: number | null;
}

export interface OpsUsageBar {
  kind: "plan" | "topup";
  remainingDisplay: string;
  totalDisplay: string;
  spentDisplay: string;
  pctUsed: number | null;
  fillFraction: number;
}

export interface OpsUsage {
  available: boolean;
  status?: string;
  planName?: string;
  renewsAt?: string;
  renewsDisplay?: string;
  subscriptionRemainingDisplay?: string;
  topupRemainingDisplay?: string;
  totalSpendableDisplay?: string;
  hasTopup: boolean;
  planBar: OpsUsageBar | null;
  topupBar: OpsUsageBar | null;
  balanceDisplay?: string;
  orgName?: string;
}

export interface OpsMcpServer {
  name: string;
  transport: string;
  tools: number;
  connected: boolean;
  disabled: boolean;
  status: string;
  source: string;
  plugin?: string;
  needsAuth: boolean;
}

export interface OpsMcpTestResult {
  ok: boolean;
  message: string;
  toolCount?: number;
}

export interface StopProcessOptions {
  expectedSessionId?: string;
  expectedCommand?: string;
}

export interface StopProcessOutcome {
  action: "stop_session" | "force_kill";
  sessionId: string;
  killed: number;
  verified: boolean;
  stale: boolean;
  remainingInSession: number;
  message: string;
}

export interface OpsState {
  cronJobs: OpsCronJob[];
  cronError: string | null;
  processes: OpsProcess[];
  processesStale: boolean;
  processesInventoryPartial: boolean;
  processesNotice: string | null;
  usage: OpsUsage | null;
  /** Loaded apart from the rest, because it is much work for the PC. Null until it was read. */
  chatUsage: ChatUsage | null;
  chatUsageLoading: boolean;
  /** Why the last attempt failed. What was read before stays. */
  chatUsageError: string | null;
  /** This gateway cannot tell. */
  chatUsageUnsupported: boolean;
  mcpServers: OpsMcpServer[];
  mcpTestResults: Record<string, OpsMcpTestResult>;
  refreshing: boolean;
  lastUpdatedAt: number | null;
  error: string | null;
}

const MAX_PROCESS_SESSIONS = 12;

let cronRunSeq = 0;

function initialState(): OpsState {
  return {
    cronJobs: [],
    cronError: null,
    processes: [],
    processesStale: false,
    processesInventoryPartial: false,
    processesNotice: null,
    usage: null,
    chatUsage: null,
    chatUsageLoading: false,
    chatUsageError: null,
    chatUsageUnsupported: false,
    mcpServers: [],
    mcpTestResults: {},
    refreshing: false,
    lastUpdatedAt: null,
    error: null,
  };
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function clamp01(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function isUnsupportedRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === -32601) return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /method not found|-32601/i.test(message);
}

const errorMessage = (error: unknown, fallback = "Unable to refresh ops status") =>
  describeError(error, fallback);

function isRealSessionId(raw: unknown): raw is string {
  return typeof raw === "string" && raw.trim().length > 0 && !raw.trim().startsWith("creating:");
}

export function parseCronManageEnvelope(
  raw: unknown,
  fallbackError = "Cron operation failed.",
): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(fallbackError);
  }
  const envelope = raw as Record<string, unknown>;
  const errText = optionalString(envelope.error);
  if (errText !== undefined) {
    throw new Error(errText);
  }
  if (envelope.success === false) {
    throw new Error(optionalString(envelope.message) ?? fallbackError);
  }
  return envelope;
}

function parseCronJob(entry: unknown): OpsCronJob | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const row = entry as Record<string, unknown>;
  const jobId = optionalString(row.job_id) ?? optionalString(row.id) ?? optionalString(row.name);
  if (!jobId) return null;
  const name = optionalString(row.name) ?? jobId;
  const stateStr = optionalString(row.state);
  const enabled =
    typeof row.enabled === "boolean"
      ? row.enabled
      : stateStr !== undefined
        ? stateStr !== "paused" && stateStr !== "disabled"
        : true;

  const job: OpsCronJob = {
    jobId,
    name,
    schedule: optionalString(row.schedule) ?? "Unscheduled",
    enabled,
  };

  if (stateStr !== undefined) job.state = stateStr;
  const promptPreview = optionalString(row.prompt_preview);
  if (promptPreview !== undefined) job.promptPreview = promptPreview;
  const nextRunAt = optionalString(row.next_run_at);
  if (nextRunAt !== undefined) job.nextRunAt = nextRunAt;
  const lastRunAt = optionalString(row.last_run_at);
  if (lastRunAt !== undefined) job.lastRunAt = lastRunAt;
  const lastStatus = optionalString(row.last_status);
  if (lastStatus !== undefined) job.lastStatus = lastStatus;
  const lastError = optionalString(row.last_error) ?? optionalString(row.last_fire_error);
  if (lastError !== undefined) job.lastError = lastError;

  return job;
}

function parseCronJobs(raw: unknown): OpsCronJob[] {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as { jobs?: unknown }).jobs)
      ? (raw as { jobs: unknown[] }).jobs
      : [];
  const jobs: OpsCronJob[] = [];
  const seen = new Set<string>();
  for (const entry of rows) {
    const parsed = parseCronJob(entry);
    if (!parsed || seen.has(parsed.jobId)) continue;
    seen.add(parsed.jobId);
    jobs.push(parsed);
  }
  return jobs;
}

function resolveSessionTitles(): Map<string, string> {
  const titles = new Map<string, string>();
  const sessions = appManager.getState().sessions;
  if (!Array.isArray(sessions)) return titles;
  for (const session of sessions) {
    if (!session || !isRealSessionId(session.id)) continue;
    const title = optionalString(session.title);
    if (title) titles.set(session.id.trim(), title);
  }
  return titles;
}

function parseProcessEntry(
  entry: unknown,
  fallbackSessionId?: string,
  sessionTitles?: Map<string, string>,
): OpsProcess | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const row = entry as Record<string, unknown>;
  const rowSessionId = optionalString(row.session_id);
  const id = optionalString(row.process_id) ?? optionalString(row.id) ?? rowSessionId;
  if (!id) return null;

  const sessionId = optionalString(fallbackSessionId) ?? rowSessionId ?? id;
  const command = optionalString(row.command) ?? "(unknown command)";
  const status = optionalString(row.status) ?? "running";
  const pid = finiteNumber(row.pid);
  const uptimeSeconds = finiteNumber(row.uptime_seconds ?? row.uptime);
  const exitCode = finiteNumber(row.exit_code);
  const sessionTitle = sessionTitles?.get(sessionId);

  const proc: OpsProcess = {
    id,
    sessionId,
    command,
    pid,
    status,
    uptimeSeconds,
    exitCode,
  };

  if (sessionTitle !== undefined) proc.sessionTitle = sessionTitle;
  const cwd = optionalString(row.cwd);
  if (cwd !== undefined) proc.cwd = cwd;
  const outputPreview = optionalString(row.output_preview) ?? optionalString(row.output_tail);
  if (outputPreview !== undefined) proc.outputPreview = outputPreview;

  return proc;
}

function parseProcessList(
  raw: unknown,
  fallbackSessionId?: string,
  sessionTitles?: Map<string, string>,
): OpsProcess[] {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as { processes?: unknown }).processes)
      ? (raw as { processes: unknown[] }).processes
      : [];
  const items: OpsProcess[] = [];
  for (const entry of rows) {
    const parsed = parseProcessEntry(entry, fallbackSessionId, sessionTitles);
    if (parsed) items.push(parsed);
  }
  return items;
}

function parseUsageBar(raw: unknown, fallbackKind: "plan" | "topup"): OpsUsageBar | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const kind = row.kind === "topup" ? "topup" : row.kind === "plan" ? "plan" : fallbackKind;
  const remainingDisplay = optionalString(row.remaining_display) ?? "$0.00";
  const totalDisplay = optionalString(row.total_display) ?? "$0.00";
  const spentDisplay = optionalString(row.spent_display) ?? "$0.00";
  const pctUsed = finiteNumber(row.pct_used);
  const fillFraction = clamp01(row.fill_fraction);
  return {
    kind,
    remainingDisplay,
    totalDisplay,
    spentDisplay,
    pctUsed,
    fillFraction,
  };
}

function parseUsageModel(
  raw: unknown,
  extras?: { balanceDisplay?: string; orgName?: string },
): OpsUsage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const planBar = parseUsageBar(row.plan_bar, "plan");
  const topupBar = parseUsageBar(row.topup_bar, "topup");
  const available =
    typeof row.available === "boolean"
      ? row.available
      : planBar !== null ||
        topupBar !== null ||
        optionalString(row.total_spendable_display) !== undefined;

  const usage: OpsUsage = {
    available,
    hasTopup: Boolean(row.has_topup) || topupBar !== null,
    planBar,
    topupBar,
  };

  const status = optionalString(row.status);
  if (status !== undefined) usage.status = status;
  const planName = optionalString(row.plan_name);
  if (planName !== undefined) usage.planName = planName;
  const renewsAt = optionalString(row.renews_at);
  if (renewsAt !== undefined) usage.renewsAt = renewsAt;
  const renewsDisplay = optionalString(row.renews_display);
  if (renewsDisplay !== undefined) usage.renewsDisplay = renewsDisplay;
  const subscriptionRemainingDisplay = optionalString(row.subscription_remaining_display);
  if (subscriptionRemainingDisplay !== undefined) {
    usage.subscriptionRemainingDisplay = subscriptionRemainingDisplay;
  }
  const topupRemainingDisplay = optionalString(row.topup_remaining_display);
  if (topupRemainingDisplay !== undefined) usage.topupRemainingDisplay = topupRemainingDisplay;
  const totalSpendableDisplay = optionalString(row.total_spendable_display);
  if (totalSpendableDisplay !== undefined) usage.totalSpendableDisplay = totalSpendableDisplay;
  if (extras?.balanceDisplay !== undefined) usage.balanceDisplay = extras.balanceDisplay;
  if (extras?.orgName !== undefined) usage.orgName = extras.orgName;

  return usage;
}

function parseBillingFallback(raw: unknown): OpsUsage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const balanceDisplay = optionalString(row.balance_display);
  const orgName = optionalString(row.org_name);
  if (row.usage && typeof row.usage === "object") {
    return parseUsageModel(row.usage, { balanceDisplay, orgName });
  }
  if (balanceDisplay !== undefined || orgName !== undefined) {
    return {
      available: true,
      hasTopup: false,
      planBar: null,
      topupBar: null,
      balanceDisplay,
      orgName,
      totalSpendableDisplay: balanceDisplay,
    };
  }
  return null;
}

function parseMcpStatusServers(raw: unknown): OpsMcpServer[] {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as { servers?: unknown }).servers)
      ? (raw as { servers: unknown[] }).servers
      : [];
  const servers: OpsMcpServer[] = [];
  const seen = new Set<string>();
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const name = optionalString(row.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);

    const disabled =
      typeof row.disabled === "boolean"
        ? row.disabled
        : typeof row.enabled === "boolean"
          ? !row.enabled
          : false;
    const status =
      optionalString(row.status) ??
      (disabled ? "disabled" : row.connected ? "connected" : "configured");
    const connected = typeof row.connected === "boolean" ? row.connected : status === "connected";
    const tools =
      typeof row.tools === "number"
        ? nonNegativeInt(row.tools)
        : Array.isArray(row.tools)
          ? row.tools.length
          : 0;

    const server: OpsMcpServer = {
      name,
      transport: optionalString(row.transport) ?? "unknown",
      tools,
      connected,
      disabled,
      status,
      source: optionalString(row.source) ?? "config",
      needsAuth: Boolean(row.needs_auth),
    };
    const plugin = optionalString(row.plugin);
    if (plugin !== undefined) server.plugin = plugin;
    servers.push(server);
  }
  return servers;
}

function collectProcessSessionIds(): { sessionIds: string[]; truncated: boolean } {
  const appState = appManager.getState();
  const sessionIds: string[] = [];
  const seen = new Set<string>();
  let truncated = false;

  const add = (raw: unknown) => {
    if (!isRealSessionId(raw)) return;
    const sid = raw.trim();
    if (seen.has(sid)) return;
    if (sessionIds.length >= MAX_PROCESS_SESSIONS) {
      truncated = true;
      return;
    }
    seen.add(sid);
    sessionIds.push(sid);
  };

  add(appState.activeSessionId);
  if (Array.isArray(appState.sessions)) {
    for (const session of appState.sessions) {
      if (session && (session.is_live || session.running)) {
        add(session.id);
      }
    }
  }
  return { sessionIds, truncated };
}

let state: OpsState = initialState();
let activeRefresh: object | null = null;
let activeChatUsage: object | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setState(next: OpsState) {
  state = next;
  emit();
}

function replaceSessionProcesses(
  sessionId: string,
  verifiedForSession: OpsProcess[],
): OpsProcess[] {
  const remaining = new Map(verifiedForSession.map((proc) => [proc.id, proc]));
  const next: OpsProcess[] = [];
  for (const existing of state.processes) {
    if (existing.sessionId !== sessionId) {
      next.push(existing);
      continue;
    }
    const updated = remaining.get(existing.id);
    if (updated) {
      next.push(updated);
      remaining.delete(existing.id);
    }
  }
  for (const added of remaining.values()) {
    next.push(added);
  }
  return next;
}

function resolveUniqueCronJob(jobIdOrName: string): OpsCronJob {
  const target = optionalString(jobIdOrName);
  if (!target) {
    throw new Error("Scheduled job identifier is required.");
  }
  const byId = state.cronJobs.find((job) => job.jobId === target);
  if (byId) return byId;

  const byName = state.cronJobs.filter((job) => job.name === target);
  if (byName.length > 1) {
    throw new Error(`Multiple scheduled jobs share the name "${target}". Select a job by ID.`);
  }
  if (byName.length === 0) {
    throw new Error("Scheduled job not found in current list. Refresh and try again.");
  }
  return byName[0];
}

export const opsStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): OpsState {
    return state;
  },

  async refresh(epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch) return;

    const flight = {};
    activeRefresh = flight;
    setState({ ...state, refreshing: true });

    const { sessionIds, truncated } = collectProcessSessionIds();
    const sessionTitles = resolveSessionTitles();

    const [cronResult, agentsResult, usageResult, mcpResult, ...sessionProcessResults] =
      await Promise.allSettled([
        appManager.request<unknown>("cron.manage", { action: "list", include_disabled: true }),
        appManager.request<unknown>("agents.list", {}),
        appManager.request<unknown>("usage.bars", {}),
        appManager.request<unknown>("mcp.servers.status", {}),
        ...sessionIds.map((sid) =>
          appManager.request<unknown>("process.list", { session_id: sid }),
        ),
      ]);

    if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== flight) {
      if (activeRefresh === flight) {
        activeRefresh = null;
        setState({ ...state, refreshing: false });
      }
      return;
    }

    let nextCronJobs = state.cronJobs;
    let nextCronError = state.cronError;
    let nextProcesses = state.processes;
    let nextProcessesStale = state.processesStale;
    let nextProcessesInventoryPartial = state.processesInventoryPartial;
    let nextProcessesNotice = state.processesNotice;
    let nextUsage = state.usage;
    let nextMcpServers = state.mcpServers;

    let succeededCount = 0;
    const errors: string[] = [];

    // 1. Cron jobs (parse envelope centrally; never treat error envelopes as empty success)
    if (cronResult.status === "fulfilled") {
      try {
        const envelope = parseCronManageEnvelope(
          cronResult.value,
          "Unable to load scheduled jobs.",
        );
        succeededCount++;
        nextCronJobs = parseCronJobs(envelope);
        nextCronError = null;
      } catch (cronErr) {
        const msg = errorMessage(cronErr, "Unable to load scheduled jobs.");
        nextCronError = msg;
        errors.push(msg);
      }
    } else if (!isUnsupportedRpcError(cronResult.reason)) {
      const msg = errorMessage(cronResult.reason, "Unable to load scheduled jobs.");
      nextCronError = msg;
      errors.push(msg);
    } else {
      nextCronError = null;
    }

    // 2. Processes (prefer richer process.list entries, merge agents.list)
    let processSourceSucceeded = false;
    let processSourceFailed = false;
    const processMap = new Map<string, OpsProcess>();

    for (let i = 0; i < sessionProcessResults.length; i++) {
      const res = sessionProcessResults[i];
      const sid = sessionIds[i];
      if (res.status === "fulfilled") {
        processSourceSucceeded = true;
        succeededCount++;
        for (const proc of parseProcessList(res.value, sid, sessionTitles)) {
          processMap.set(proc.id, proc);
        }
      } else if (!isUnsupportedRpcError(res.reason)) {
        processSourceFailed = true;
        errors.push(errorMessage(res.reason));
      }
    }

    if (agentsResult.status === "fulfilled") {
      processSourceSucceeded = true;
      succeededCount++;
      for (const proc of parseProcessList(agentsResult.value, undefined, sessionTitles)) {
        if (!processMap.has(proc.id)) {
          processMap.set(proc.id, proc);
        }
      }
    } else if (!isUnsupportedRpcError(agentsResult.reason)) {
      processSourceFailed = true;
      errors.push(errorMessage(agentsResult.reason));
    }

    if (processSourceSucceeded) {
      nextProcesses = Array.from(processMap.values());
      nextProcessesStale = false;
      nextProcessesInventoryPartial = truncated || processSourceFailed;
      nextProcessesNotice = nextProcessesInventoryPartial
        ? "This list may be incomplete. Other chats may have running processes."
        : null;
    } else if (processSourceFailed) {
      nextProcessesStale = state.processes.length > 0;
      nextProcessesInventoryPartial = true;
      nextProcessesNotice = "Process refresh failed; displayed list may be stale.";
    }

    // 3. Usage bars (with billing.state fallback if unsupported or unavailable)
    let needBillingFallback = false;
    if (usageResult.status === "fulfilled") {
      succeededCount++;
      const parsedUsage = parseUsageModel(usageResult.value);
      if (parsedUsage) {
        nextUsage = parsedUsage;
        if (!parsedUsage.available) {
          needBillingFallback = true;
        }
      } else {
        needBillingFallback = true;
      }
    } else if (isUnsupportedRpcError(usageResult.reason)) {
      needBillingFallback = true;
    } else {
      errors.push(errorMessage(usageResult.reason));
      needBillingFallback = true;
    }

    // 4. MCP servers (with mcp.servers.list fallback if status is unsupported)
    let needMcpListFallback = false;
    if (mcpResult.status === "fulfilled") {
      succeededCount++;
      nextMcpServers = parseMcpStatusServers(mcpResult.value);
    } else if (isUnsupportedRpcError(mcpResult.reason)) {
      needMcpListFallback = true;
    } else {
      errors.push(errorMessage(mcpResult.reason));
    }

    if (needBillingFallback || needMcpListFallback) {
      const [billingRes, mcpListRes] = await Promise.allSettled([
        needBillingFallback
          ? appManager.request<unknown>("billing.state", {})
          : Promise.resolve(null),
        needMcpListFallback
          ? appManager.request<unknown>("mcp.servers.list", {})
          : Promise.resolve(null),
      ]);

      if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== flight) {
        if (activeRefresh === flight) {
          activeRefresh = null;
          setState({ ...state, refreshing: false });
        }
        return;
      }

      if (needBillingFallback) {
        if (billingRes.status === "fulfilled" && billingRes.value !== null) {
          succeededCount++;
          const fallbackUsage = parseBillingFallback(billingRes.value);
          if (fallbackUsage) {
            nextUsage = fallbackUsage;
          }
        } else if (billingRes.status === "rejected" && !isUnsupportedRpcError(billingRes.reason)) {
          errors.push(errorMessage(billingRes.reason));
        }
      }

      if (needMcpListFallback) {
        if (mcpListRes.status === "fulfilled" && mcpListRes.value !== null) {
          succeededCount++;
          nextMcpServers = parseMcpStatusServers(mcpListRes.value);
        } else if (mcpListRes.status === "rejected" && !isUnsupportedRpcError(mcpListRes.reason)) {
          errors.push(errorMessage(mcpListRes.reason));
        }
      }
    }

    activeRefresh = null;

    setState({
      ...state,
      cronJobs: nextCronJobs,
      cronError: nextCronError,
      processes: nextProcesses,
      processesStale: nextProcessesStale,
      processesInventoryPartial: nextProcessesInventoryPartial,
      processesNotice: nextProcessesNotice,
      usage: nextUsage,
      mcpServers: nextMcpServers,
      refreshing: false,
      lastUpdatedAt: succeededCount > 0 ? Date.now() : state.lastUpdatedAt,
      error: succeededCount === 0 && errors.length > 0 ? errors[0] : null,
    });
  },

  async refreshChatUsage(epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch || activeChatUsage) return;
    const flight = {};
    activeChatUsage = flight;
    setState({ ...state, chatUsageLoading: true });
    let result: Partial<OpsState>;
    try {
      const chatUsage = parseChatUsage(
        await appManager.request<unknown>("projects.tree", {
          session_limit: CHAT_USAGE_LIMIT,
          preview_limit: CHAT_USAGE_LIMIT,
        }),
      );
      if (!chatUsage) throw new Error("Hermes sent an answer that this app cannot read.");
      result = { chatUsage, chatUsageError: null, chatUsageUnsupported: false };
    } catch (error) {
      result = isUnsupportedRpcError(error)
        ? { chatUsage: null, chatUsageError: null, chatUsageUnsupported: true }
        : { chatUsageError: errorMessage(error, "Unable to load usage by chat.") };
    }
    // After a reset this belongs to another gateway.
    if (activeChatUsage !== flight) return;
    activeChatUsage = null;
    if (appManager.getEndpointEpoch() !== epoch) result = {};
    setState({ ...state, ...result, chatUsageLoading: false });
  },

  async runCronJob(
    jobIdOrName: string,
    epoch: number,
  ): Promise<{ sessionId?: string; admissionId?: string } | null> {
    if (appManager.getEndpointEpoch() !== epoch) return null;
    const match =
      state.cronJobs.find((job) => job.jobId === jobIdOrName) ??
      state.cronJobs.find((job) => job.name === jobIdOrName);
    const jobId = match?.jobId ?? jobIdOrName;
    const requestId = `ops-cron-${Date.now()}-${++cronRunSeq}`;

    try {
      const result = await appManager.request<{
        session_id?: string;
        admission_id?: string;
      }>("cron.submit", {
        job_id: jobId,
        request_id: requestId,
        extra_prompt: null,
      });

      if (appManager.getEndpointEpoch() !== epoch) return null;
      return {
        sessionId: optionalString(result?.session_id),
        admissionId: optionalString(result?.admission_id),
      };
    } catch (error) {
      if (isUnsupportedRpcError(error)) return null;
      throw error;
    }
  },

  async toggleCronJob(jobIdOrName: string, enable: boolean, epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch) return;

    const matched = resolveUniqueCronJob(jobIdOrName);
    const fallbackErr = enable
      ? "Could not resume scheduled job."
      : "Could not pause scheduled job.";

    let rawResult: unknown;
    try {
      rawResult = await appManager.request<unknown>("cron.manage", {
        action: enable ? "resume" : "pause",
        name: matched.name,
      });
    } catch (error) {
      if (appManager.getEndpointEpoch() !== epoch) return;
      if (isUnsupportedRpcError(error)) {
        throw new Error("Cron management is not supported by this gateway.");
      }
      throw error;
    }

    if (appManager.getEndpointEpoch() !== epoch) return;

    const envelope = parseCronManageEnvelope(rawResult, fallbackErr);
    const rawJob = envelope.job;
    const updatedJob = rawJob ? parseCronJob(rawJob) : null;
    const rawJobObj =
      rawJob && typeof rawJob === "object" && !Array.isArray(rawJob)
        ? (rawJob as Record<string, unknown>)
        : null;
    const hasDefinitiveEnabledState =
      updatedJob !== null &&
      updatedJob.jobId === matched.jobId &&
      rawJobObj !== null &&
      (typeof rawJobObj.enabled === "boolean" || optionalString(rawJobObj.state) !== undefined);

    if (hasDefinitiveEnabledState && updatedJob) {
      const nextCronJobs = state.cronJobs.map((job) =>
        job.jobId === matched.jobId ? updatedJob : job,
      );
      setState({
        ...state,
        cronJobs: nextCronJobs,
        cronError: null,
        error: null,
      });
      if (updatedJob.enabled !== enable) {
        throw new Error(
          `Gateway kept "${matched.name}" ${updatedJob.enabled ? "enabled" : "paused"}.`,
        );
      }
      return;
    }

    // Response omitted a definitive job row: reconcile via authoritative cron.manage list.
    let listRaw: unknown;
    try {
      listRaw = await appManager.request<unknown>("cron.manage", {
        action: "list",
        include_disabled: true,
      });
    } catch (listErr) {
      if (appManager.getEndpointEpoch() !== epoch) return;
      if (isUnsupportedRpcError(listErr)) {
        throw new Error("Cron list reconciliation is not supported by this gateway.");
      }
      throw listErr;
    }

    if (appManager.getEndpointEpoch() !== epoch) return;

    const listEnvelope = parseCronManageEnvelope(
      listRaw,
      "Unable to verify scheduled job state after update.",
    );
    const refreshedJobs = parseCronJobs(listEnvelope);
    setState({
      ...state,
      cronJobs: refreshedJobs,
      cronError: null,
      error: null,
    });

    const reconciled = refreshedJobs.find((job) => job.jobId === matched.jobId);
    if (!reconciled) {
      throw new Error(`Scheduled job "${matched.name}" is no longer present on this gateway.`);
    }
    if (reconciled.enabled !== enable) {
      throw new Error(
        `Gateway reported "${reconciled.name}" is still ${reconciled.enabled ? "enabled" : "paused"}.`,
      );
    }
  },

  async stopProcess(
    processId: string,
    forceKill: boolean,
    epoch: number,
    options?: StopProcessOptions,
  ): Promise<StopProcessOutcome | null> {
    if (appManager.getEndpointEpoch() !== epoch) return null;

    const match = state.processes.find((p) => p.id === processId);
    if (!match) {
      throw new Error("Target process is no longer in the process list. Refresh and try again.");
    }
    if (options?.expectedSessionId !== undefined && match.sessionId !== options.expectedSessionId) {
      throw new Error("The process now belongs to another chat. Refresh and try again.");
    }
    if (options?.expectedCommand !== undefined && match.command !== options.expectedCommand) {
      throw new Error("Target process changed before confirmation. Refresh and try again.");
    }

    const sessionId = match.sessionId;
    if (!isRealSessionId(sessionId)) {
      throw new Error(
        "Hermes did not say which chat the process belongs to. Refresh and try again.",
      );
    }

    const sessionProcesses = state.processes.filter((proc) => proc.sessionId === sessionId);
    const place = `in ${resolveSessionTitles().get(sessionId) || "Untitled chat"}`;

    const reconcileViaProcessList = async (
      action: "stop_session" | "force_kill",
      killedCount: number,
      baseMessage: string,
    ): Promise<StopProcessOutcome | null> => {
      try {
        const listRes = await appManager.request<unknown>("process.list", {
          session_id: sessionId,
        });
        if (appManager.getEndpointEpoch() !== epoch) return null;
        const verifiedForSession = parseProcessList(listRes, sessionId, resolveSessionTitles());
        const nextProcesses = replaceSessionProcesses(sessionId, verifiedForSession);
        const remainingInSession = verifiedForSession.length;
        const notice =
          remainingInSession > 0
            ? `${baseMessage} ${remainingInSession} still ${remainingInSession === 1 ? "runs" : "run"} ${place}.`
            : `${baseMessage} Nothing runs ${place} any more.`;
        setState({
          ...state,
          processes: nextProcesses,
          processesStale: false,
          processesInventoryPartial: false,
          processesNotice: notice,
          error: null,
        });
        return {
          action,
          sessionId,
          killed: killedCount,
          verified: true,
          stale: false,
          remainingInSession,
          message: notice,
        };
      } catch (refreshErr) {
        if (appManager.getEndpointEpoch() !== epoch) return null;
        const staleMsg = `${baseMessage} The list could not be read again, so it may be old: ${errorMessage(refreshErr, "Hermes did not say why.")}`;
        setState({
          ...state,
          processesStale: true,
          processesNotice: staleMsg,
        });
        return {
          action,
          sessionId,
          killed: killedCount,
          verified: false,
          stale: true,
          remainingInSession: sessionProcesses.length,
          message: staleMsg,
        };
      }
    };

    if (forceKill) {
      let killResult: { status?: string; error?: string | null } | undefined;
      try {
        killResult = await appManager.request<{
          status?: string;
          error?: string | null;
        }>("process.kill", {
          session_id: sessionId,
          process_id: processId,
        });
      } catch (error) {
        if (appManager.getEndpointEpoch() !== epoch) return null;
        if (isUnsupportedRpcError(error)) {
          return reconcileViaProcessList(
            "force_kill",
            0,
            "This gateway cannot force-kill a process.",
          );
        }
        throw error;
      }

      if (appManager.getEndpointEpoch() !== epoch) return null;

      if (killResult?.status === "error") {
        throw new Error(optionalString(killResult?.error) ?? "Could not kill process.");
      }

      if (killResult?.status === "killed" || killResult?.status === "already_exited") {
        const nextProcesses = state.processes.filter((proc) => proc.id !== processId);
        const remainingInSession = nextProcesses.filter(
          (proc) => proc.sessionId === sessionId,
        ).length;
        const msg =
          killResult.status === "killed"
            ? `Force-killed "${match.command}".`
            : `Process "${match.command}" had already exited.`;
        setState({
          ...state,
          processes: nextProcesses,
          processesNotice: msg,
          error: null,
        });
        return {
          action: "force_kill",
          sessionId,
          killed: killResult.status === "killed" ? 1 : 0,
          verified: true,
          stale: false,
          remainingInSession,
          message: msg,
        };
      }

      return reconcileViaProcessList(
        "force_kill",
        0,
        `Hermes answered the force kill with "${optionalString(killResult?.status) ?? "unknown"}".`,
      );
    }

    // Graceful session stop: never substitute force-kill; validate count and reconcile.
    let stopResult: unknown;
    try {
      stopResult = await appManager.request<unknown>("process.stop", { session_id: sessionId });
    } catch (error) {
      if (appManager.getEndpointEpoch() !== epoch) return null;
      if (isUnsupportedRpcError(error)) {
        return reconcileViaProcessList(
          "stop_session",
          0,
          "This gateway cannot stop the processes of a chat.",
        );
      }
      throw error;
    }

    if (appManager.getEndpointEpoch() !== epoch) return null;

    const killedRaw =
      stopResult && typeof stopResult === "object" && !Array.isArray(stopResult)
        ? (stopResult as { killed?: unknown }).killed
        : undefined;
    const killedCount =
      typeof killedRaw === "number" && Number.isFinite(killedRaw) && killedRaw >= 0
        ? Math.floor(killedRaw)
        : null;

    const fullyVerifiedCount =
      killedCount !== null &&
      killedCount >= sessionProcesses.length &&
      sessionProcesses.length > 0 &&
      !state.processesInventoryPartial &&
      !state.processesStale;

    if (fullyVerifiedCount) {
      const nextProcesses = state.processes.filter((proc) => proc.sessionId !== sessionId);
      const msg = `Stopped ${killedCount} ${killedCount === 1 ? "process" : "processes"} ${place}.`;
      setState({
        ...state,
        processes: nextProcesses,
        processesStale: false,
        processesNotice: msg,
        error: null,
      });
      return {
        action: "stop_session",
        sessionId,
        killed: killedCount,
        verified: true,
        stale: false,
        remainingInSession: 0,
        message: msg,
      };
    }

    const reason =
      killedCount === null
        ? "Hermes did not say how many processes it stopped."
        : killedCount === 0
          ? `Hermes stopped no process ${place}.`
          : `Hermes stopped ${killedCount} of ${sessionProcesses.length} processes.`;

    return reconcileViaProcessList("stop_session", killedCount ?? 0, reason);
  },

  async testMcpServer(name: string, epoch: number): Promise<OpsMcpTestResult | null> {
    if (appManager.getEndpointEpoch() !== epoch) return null;

    let outcome: OpsMcpTestResult;
    try {
      const result = await appManager.request<{
        ok?: boolean;
        tools?: unknown[];
        error?: string | null;
        oauth_needed?: boolean;
      }>("mcp.servers.test", { name });

      if (appManager.getEndpointEpoch() !== epoch) return null;

      const toolCount = Array.isArray(result?.tools) ? result.tools.length : undefined;
      if (result?.ok) {
        const count = toolCount ?? 0;
        outcome = {
          ok: true,
          message: `Connected (${count} ${count === 1 ? "tool" : "tools"})`,
          toolCount: count,
        };
      } else {
        outcome = {
          ok: false,
          message:
            optionalString(result?.error) ??
            (result?.oauth_needed ? "Authentication required" : "Connection test failed"),
          ...(toolCount !== undefined ? { toolCount } : {}),
        };
      }
    } catch (error) {
      if (appManager.getEndpointEpoch() !== epoch) return null;
      outcome = {
        ok: false,
        message: isUnsupportedRpcError(error)
          ? "MCP test not supported by this gateway"
          : errorMessage(error, "Connection test failed"),
      };
    }

    setState({
      ...state,
      mcpTestResults: {
        ...state.mcpTestResults,
        [name]: outcome,
      },
    });
    return outcome;
  },

  async reloadMcp(epoch: number): Promise<{ status: string; message?: string } | null> {
    if (appManager.getEndpointEpoch() !== epoch) return null;
    try {
      const result = await appManager.request<{
        status?: string;
        message?: string | null;
      }>("reload.mcp", { confirm: true });

      if (appManager.getEndpointEpoch() !== epoch) return null;

      // Refresh MCP server list after reload
      try {
        const statusRes = await appManager.request<unknown>("mcp.servers.status", {});
        if (appManager.getEndpointEpoch() === epoch) {
          setState({
            ...state,
            mcpServers: parseMcpStatusServers(statusRes),
            lastUpdatedAt: Date.now(),
            error: null,
          });
        }
      } catch (refreshError) {
        if (isUnsupportedRpcError(refreshError)) {
          try {
            const listRes = await appManager.request<unknown>("mcp.servers.list", {});
            if (appManager.getEndpointEpoch() === epoch) {
              setState({
                ...state,
                mcpServers: parseMcpStatusServers(listRes),
                lastUpdatedAt: Date.now(),
                error: null,
              });
            }
          } catch {
            // Keep existing servers on secondary refresh failure
          }
        }
      }

      if (appManager.getEndpointEpoch() !== epoch) return null;
      return {
        status: optionalString(result?.status) ?? "reloaded",
        message: optionalString(result?.message),
      };
    } catch (error) {
      if (isUnsupportedRpcError(error)) return null;
      throw error;
    }
  },

  reset(): void {
    activeRefresh = null;
    activeChatUsage = null;
    setState(initialState());
  },
};

export function useOpsStore(): OpsState {
  return useSyncExternalStore(opsStore.subscribe, opsStore.getSnapshot, opsStore.getSnapshot);
}
