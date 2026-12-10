import { useSyncExternalStore } from "react";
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

export interface OpsState {
  cronJobs: OpsCronJob[];
  processes: OpsProcess[];
  usage: OpsUsage | null;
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
    processes: [],
    usage: null,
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

function errorMessage(error: unknown, fallback = "Unable to refresh ops status"): string {
  if (error instanceof Error && error.message) return error.message;
  if (
    error &&
    typeof error === "object" &&
    typeof (error as { message?: unknown }).message === "string" &&
    (error as { message: string }).message.length > 0
  ) {
    return (error as { message: string }).message;
  }
  return fallback;
}

function isRealSessionId(raw: unknown): raw is string {
  return typeof raw === "string" && raw.trim().length > 0 && !raw.trim().startsWith("creating:");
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

function parseProcessEntry(entry: unknown, fallbackSessionId?: string): OpsProcess | null {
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

  const proc: OpsProcess = {
    id,
    sessionId,
    command,
    pid,
    status,
    uptimeSeconds,
    exitCode,
  };

  const cwd = optionalString(row.cwd);
  if (cwd !== undefined) proc.cwd = cwd;
  const outputPreview = optionalString(row.output_preview) ?? optionalString(row.output_tail);
  if (outputPreview !== undefined) proc.outputPreview = outputPreview;

  return proc;
}

function parseProcessList(raw: unknown, fallbackSessionId?: string): OpsProcess[] {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as { processes?: unknown }).processes)
      ? (raw as { processes: unknown[] }).processes
      : [];
  const items: OpsProcess[] = [];
  for (const entry of rows) {
    const parsed = parseProcessEntry(entry, fallbackSessionId);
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

function collectProcessSessionIds(): string[] {
  const appState = appManager.getState();
  const sessionIds: string[] = [];
  const seen = new Set<string>();

  const add = (raw: unknown) => {
    if (sessionIds.length >= MAX_PROCESS_SESSIONS) return;
    if (!isRealSessionId(raw)) return;
    const sid = raw.trim();
    if (seen.has(sid)) return;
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
  return sessionIds;
}

let state: OpsState = initialState();
let activeRefresh: object | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setState(next: OpsState) {
  state = next;
  emit();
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

    const sessionIds = collectProcessSessionIds();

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
    let nextProcesses = state.processes;
    let nextUsage = state.usage;
    let nextMcpServers = state.mcpServers;

    let succeededCount = 0;
    const errors: string[] = [];

    // 1. Cron jobs
    if (cronResult.status === "fulfilled") {
      succeededCount++;
      nextCronJobs = parseCronJobs(cronResult.value);
    } else if (!isUnsupportedRpcError(cronResult.reason)) {
      errors.push(errorMessage(cronResult.reason));
    }

    // 2. Processes (prefer richer process.list entries, merge agents.list)
    let processSourceSucceeded = false;
    const processMap = new Map<string, OpsProcess>();

    for (let i = 0; i < sessionProcessResults.length; i++) {
      const res = sessionProcessResults[i];
      const sid = sessionIds[i];
      if (res.status === "fulfilled") {
        processSourceSucceeded = true;
        succeededCount++;
        for (const proc of parseProcessList(res.value, sid)) {
          processMap.set(proc.id, proc);
        }
      } else if (!isUnsupportedRpcError(res.reason)) {
        errors.push(errorMessage(res.reason));
      }
    }

    if (agentsResult.status === "fulfilled") {
      processSourceSucceeded = true;
      succeededCount++;
      for (const proc of parseProcessList(agentsResult.value)) {
        if (!processMap.has(proc.id)) {
          processMap.set(proc.id, proc);
        }
      }
    } else if (!isUnsupportedRpcError(agentsResult.reason)) {
      errors.push(errorMessage(agentsResult.reason));
    }

    if (processSourceSucceeded) {
      nextProcesses = Array.from(processMap.values());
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
      processes: nextProcesses,
      usage: nextUsage,
      mcpServers: nextMcpServers,
      refreshing: false,
      lastUpdatedAt: succeededCount > 0 ? Date.now() : state.lastUpdatedAt,
      error: succeededCount === 0 && errors.length > 0 ? errors[0] : null,
    });
  },

  async runCronJob(
    name: string,
    epoch: number,
  ): Promise<{ sessionId?: string; admissionId?: string } | null> {
    if (appManager.getEndpointEpoch() !== epoch) return null;
    const match = state.cronJobs.find((job) => job.jobId === name || job.name === name);
    const jobId = match?.jobId ?? name;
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

  async toggleCronJob(name: string, enable: boolean, epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch) return;
    try {
      const result = await appManager.request<{
        success?: boolean | null;
        error?: string | null;
        job?: unknown;
      }>("cron.manage", {
        action: enable ? "resume" : "pause",
        name,
      });

      if (appManager.getEndpointEpoch() !== epoch) return;

      if (result && result.success === false && typeof result.error === "string" && result.error) {
        throw new Error(result.error);
      }

      const updatedJob = result?.job ? parseCronJob(result.job) : null;
      const nextCronJobs = state.cronJobs.map((job) => {
        if (job.name !== name && job.jobId !== name) return job;
        if (updatedJob) return updatedJob;
        return {
          ...job,
          enabled: enable,
          state: enable ? "active" : "paused",
        };
      });

      setState({
        ...state,
        cronJobs: nextCronJobs,
        error: null,
      });
    } catch (error) {
      if (isUnsupportedRpcError(error)) return;
      throw error;
    }
  },

  async stopProcess(processId: string, forceKill: boolean, epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch) return;
    const match = state.processes.find((p) => p.id === processId);
    const activeSid = appManager.getState().activeSessionId;
    const fallbackSid = isRealSessionId(activeSid) ? activeSid.trim() : undefined;
    const sessionId = match?.sessionId ?? fallbackSid ?? processId;

    try {
      if (forceKill) {
        const result = await appManager.request<{
          status?: string;
          error?: string | null;
        }>("process.kill", {
          session_id: sessionId,
          process_id: processId,
        });
        if (appManager.getEndpointEpoch() !== epoch) return;
        if (result?.status === "error") {
          throw new Error(optionalString(result?.error) ?? "Could not kill process.");
        }
      } else {
        await appManager.request("process.stop", sessionId ? { session_id: sessionId } : {});
        if (appManager.getEndpointEpoch() !== epoch) return;
      }

      const nextProcesses = state.processes.filter((proc) => {
        if (forceKill) return proc.id !== processId;
        return proc.id !== processId && proc.sessionId !== sessionId;
      });

      setState({
        ...state,
        processes: nextProcesses,
        error: null,
      });
    } catch (error) {
      if (isUnsupportedRpcError(error)) return;
      throw error;
    }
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
    setState(initialState());
  },
};

export function useOpsStore(): OpsState {
  return useSyncExternalStore(opsStore.subscribe, opsStore.getSnapshot, opsStore.getSnapshot);
}
