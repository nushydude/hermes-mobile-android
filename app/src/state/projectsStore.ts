import { useSyncExternalStore } from "react";
import { appManager } from "./index";

export interface ProjectItem {
  id: string;
  name: string;
  cwd?: string;
  sessionIds: string[];
}

export interface PendingGroupApproval {
  actionId: string;
  requestId?: string;
  memberId: string;
  memberLabel?: string;
  taskId: string;
  executionGeneration: number | null;
  commandPreview?: string;
  description?: string;
  scope?: string;
  tool?: string;
  hasActionDetails: boolean;
}

export interface GroupItem {
  id: string;
  name: string;
  status: string;
  pendingApprovals: number;
  memberCount: number;
  pendingActions: PendingGroupApproval[];
  pendingDetailsMissing?: boolean;
}

export interface ProjectsState {
  projects: ProjectItem[];
  groups: GroupItem[];
  refreshing: boolean;
  inFlightApprovalKeys: string[];
  lastUpdatedAt: number | null;
  error: string | null;
}

export interface SubmitGroupApprovalInput {
  roomId: string;
  actionId: string;
  memberId: string;
  taskId: string;
  executionGeneration: number;
  choice: "once" | "deny";
}

export type GroupApprovalOutcomeStatus =
  | "approved"
  | "denied"
  | "rejected"
  | "already_resolved"
  | "stale_generation"
  | "stale_epoch"
  | "in_flight"
  | "invalid_request"
  | "unsupported"
  | "ambiguous"
  | "lost_ack";

export interface GroupApprovalOutcome {
  status: GroupApprovalOutcomeStatus;
  approved: boolean;
  reconciled: boolean;
  stillPending: boolean;
  message: string;
  result?: Record<string, unknown>;
}

const MAX_PROJECT_SESSION_FETCHES = 12;
const MAX_GROUP_STATE_FETCHES = 12;

let approveSeq = 0;
let stopSeq = 0;

export function approvalFlightKey(roomId: string, actionId: string): string {
  return `${roomId}::${actionId}`;
}

function initialState(): ProjectsState {
  return {
    projects: [],
    groups: [],
    refreshing: false,
    inFlightApprovalKeys: [],
    lastUpdatedAt: null,
    error: null,
  };
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function finiteNonNegativeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

function isUnsupportedRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === -32601) return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /method not found|-32601/i.test(message);
}

function errorMessage(error: unknown, fallback = "Unable to refresh projects and rooms"): string {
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

function parseProjectCwd(row: Record<string, unknown>): string | undefined {
  const direct =
    optionalString(row.primary_path) ?? optionalString(row.cwd) ?? optionalString(row.path);
  if (direct) return direct;
  if (Array.isArray(row.folders)) {
    let firstPath: string | undefined;
    for (const folder of row.folders) {
      if (!folder || typeof folder !== "object" || Array.isArray(folder)) continue;
      const folderRow = folder as Record<string, unknown>;
      const path = optionalString(folderRow.path);
      if (!path) continue;
      if (folderRow.is_primary === true) return path;
      if (!firstPath) firstPath = path;
    }
    return firstPath;
  }
  return undefined;
}

function parseProjectsList(raw: unknown): ProjectItem[] {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as { projects?: unknown }).projects)
      ? (raw as { projects: unknown[] }).projects
      : [];
  const projects: ProjectItem[] = [];
  const seen = new Set<string>();
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    if (row.archived === true) continue;
    const id = optionalString(row.id) ?? optionalString(row.slug);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const name = optionalString(row.name) ?? optionalString(row.label) ?? id;
    const cwd = parseProjectCwd(row);
    const sessionIds: string[] = [];
    if (Array.isArray(row.sessionIds)) {
      for (const sid of row.sessionIds) {
        const clean = optionalString(sid);
        if (clean && !sessionIds.includes(clean)) sessionIds.push(clean);
      }
    }

    const item: ProjectItem = { id, name, sessionIds };
    if (cwd !== undefined) item.cwd = cwd;
    projects.push(item);
  }
  return projects;
}

function parseProjectSessions(raw: unknown): string[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const root = raw as Record<string, unknown>;
  const node =
    root.project && typeof root.project === "object" && !Array.isArray(root.project)
      ? (root.project as Record<string, unknown>)
      : root;

  const ids: string[] = [];
  const seen = new Set<string>();
  const addId = (value: unknown) => {
    const id = optionalString(value);
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };

  if (Array.isArray(node.sessionIds)) {
    for (const sid of node.sessionIds) addId(sid);
  }
  if (Array.isArray(node.session_ids)) {
    for (const sid of node.session_ids) addId(sid);
  }
  if (Array.isArray(node.previewSessions)) {
    for (const session of node.previewSessions) {
      if (session && typeof session === "object" && !Array.isArray(session)) {
        addId((session as Record<string, unknown>).id);
      }
    }
  }
  if (Array.isArray(node.sessions)) {
    for (const session of node.sessions) {
      if (typeof session === "string") {
        addId(session);
      } else if (session && typeof session === "object" && !Array.isArray(session)) {
        addId((session as Record<string, unknown>).id);
      }
    }
  }
  if (Array.isArray(node.repos)) {
    for (const repo of node.repos) {
      if (!repo || typeof repo !== "object" || Array.isArray(repo)) continue;
      const groups = (repo as Record<string, unknown>).groups;
      if (!Array.isArray(groups)) continue;
      for (const lane of groups) {
        if (!lane || typeof lane !== "object" || Array.isArray(lane)) continue;
        const sessions = (lane as Record<string, unknown>).sessions;
        if (!Array.isArray(sessions)) continue;
        for (const session of sessions) {
          if (session && typeof session === "object" && !Array.isArray(session)) {
            addId((session as Record<string, unknown>).id);
          }
        }
      }
    }
  }
  return ids;
}

function extractMemberLabels(room: Record<string, unknown> | null): Map<string, string> {
  const labels = new Map<string, string>();
  if (!room || !Array.isArray(room.members)) return labels;
  for (const member of room.members) {
    if (!member || typeof member !== "object" || Array.isArray(member)) continue;
    const row = member as Record<string, unknown>;
    const memberId = optionalString(row.member_id) ?? optionalString(row.id);
    if (!memberId) continue;
    const label =
      optionalString(row.display_name) ??
      optionalString(row.name) ??
      optionalString(row.handle) ??
      optionalString(row.profile);
    if (label) labels.set(memberId, label);
  }
  return labels;
}

function parsePendingApprovals(
  driverStatus: Record<string, unknown>,
  memberLabels: Map<string, string>,
): PendingGroupApproval[] {
  const actions = driverStatus.pending_actions;
  if (!Array.isArray(actions)) return [];
  const parsed: PendingGroupApproval[] = [];
  const seenActionIds = new Map<string, number>();

  for (const action of actions) {
    if (!action || typeof action !== "object" || Array.isArray(action)) continue;
    const row = action as Record<string, unknown>;
    const kind = optionalString(row.kind);
    if (kind !== "approval") continue;

    const memberId = optionalString(row.member_id) ?? "";
    const memberLabel =
      optionalString(row.member_display_name) ??
      optionalString(row.member_name) ??
      optionalString(row.display_name) ??
      optionalString(row.handle) ??
      (memberId ? memberLabels.get(memberId) : undefined);
    const taskId = optionalString(row.task_id) ?? "";
    const executionGeneration = finiteNonNegativeInt(row.execution_generation);
    const requestId =
      optionalString(row.request_id) ??
      optionalString(row.approval_id) ??
      optionalString(row.prompt_id);
    const explicitActionId = optionalString(row.action_id) ?? optionalString(row.id) ?? requestId;

    const commandPreview =
      optionalString(row.command) ??
      optionalString(row.command_preview) ??
      optionalString(row.action_preview) ??
      optionalString(row.action) ??
      optionalString(row.prompt) ??
      optionalString(row.summary) ??
      optionalString(row.title) ??
      optionalString(row.label);
    const tool = optionalString(row.tool_name) ?? optionalString(row.tool);
    const description =
      optionalString(row.description) ?? optionalString(row.reason) ?? optionalString(row.message);
    const threadId = optionalString(row.thread_id);
    const scope =
      optionalString(row.scope) ??
      optionalString(row.cwd) ??
      optionalString(row.workdir) ??
      optionalString(row.path) ??
      optionalString(row.session_id) ??
      (threadId ? `thread:${threadId}` : undefined);

    const baseIdentity =
      explicitActionId ??
      `${memberId}::${taskId}::${executionGeneration ?? "missing"}::${commandPreview ?? tool ?? description ?? ""}`;
    const dupCount = seenActionIds.get(baseIdentity) ?? 0;
    seenActionIds.set(baseIdentity, dupCount + 1);
    const actionId = dupCount === 0 ? baseIdentity : `${baseIdentity}::${dupCount}`;

    const hasIdentity = memberId.length > 0 && taskId.length > 0 && executionGeneration !== null;
    const hasPreview = Boolean(commandPreview || tool || description);
    const hasActionDetails = hasIdentity && hasPreview;

    const entry: PendingGroupApproval = {
      actionId,
      memberId,
      taskId,
      executionGeneration,
      hasActionDetails,
    };
    if (requestId !== undefined) entry.requestId = requestId;
    if (memberLabel !== undefined) entry.memberLabel = memberLabel;
    if (commandPreview !== undefined) entry.commandPreview = commandPreview;
    if (description !== undefined && description !== commandPreview) {
      entry.description = description;
    }
    if (scope !== undefined) entry.scope = scope;
    if (tool !== undefined) entry.tool = tool;

    parsed.push(entry);
  }
  return parsed;
}

function parseGroupsList(raw: unknown): GroupItem[] {
  const rows =
    raw && typeof raw === "object" && Array.isArray((raw as { rooms?: unknown }).rooms)
      ? (raw as { rooms: unknown[] }).rooms
      : [];
  const groups: GroupItem[] = [];
  const seen = new Set<string>();
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const id = optionalString(row.room_id) ?? optionalString(row.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const name = optionalString(row.name) ?? id;
    const memberCount = Array.isArray(row.members)
      ? row.members.length
      : nonNegativeInt(row.member_count);
    const disbanded = typeof row.disbanded_at === "number" && Number.isFinite(row.disbanded_at);
    const status = optionalString(row.status) ?? (disbanded ? "disbanded" : "idle");
    const pendingApprovals = nonNegativeInt(row.pending_approvals);

    groups.push({
      id,
      name,
      status,
      pendingApprovals,
      memberCount,
      pendingActions: [],
      pendingDetailsMissing: pendingApprovals > 0,
    });
  }
  return groups;
}

function applyGroupState(
  base: GroupItem,
  raw: unknown,
): { group: GroupItem; pendingActions: PendingGroupApproval[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { group: base, pendingActions: base.pendingActions };
  }
  const res = raw as Record<string, unknown>;
  let memberCount = base.memberCount;
  let name = base.name;
  let disbanded = base.status === "disbanded";
  let roomRecord: Record<string, unknown> | null = null;

  if (res.room && typeof res.room === "object" && !Array.isArray(res.room)) {
    roomRecord = res.room as Record<string, unknown>;
    name = optionalString(roomRecord.name) ?? name;
    if (Array.isArray(roomRecord.members)) memberCount = roomRecord.members.length;
    if (typeof roomRecord.disbanded_at === "number" && Number.isFinite(roomRecord.disbanded_at)) {
      disbanded = true;
    }
  }

  let status = disbanded ? "disbanded" : base.status;
  let pendingApprovals = base.pendingApprovals;
  let pendingActions: PendingGroupApproval[] = [];
  let pendingDetailsMissing = false;

  if (
    res.driver_status &&
    typeof res.driver_status === "object" &&
    !Array.isArray(res.driver_status)
  ) {
    const driver = res.driver_status as Record<string, unknown>;
    const memberLabels = extractMemberLabels(roomRecord);
    if (Array.isArray(driver.pending_actions)) {
      pendingActions = parsePendingApprovals(driver, memberLabels);
      pendingApprovals = pendingActions.length;
      pendingDetailsMissing = pendingActions.some((item) => !item.hasActionDetails);
    } else {
      pendingDetailsMissing = pendingApprovals > 0 || driver.blocked === true;
    }

    if (!disbanded) {
      if (pendingApprovals > 0 || driver.blocked === true) {
        status = "blocked";
      } else if (driver.working === true || driver.running === true) {
        status = "running";
      } else {
        status = "idle";
      }
    }
  } else {
    pendingDetailsMissing = pendingApprovals > 0;
  }

  return {
    group: {
      ...base,
      name,
      status,
      pendingApprovals,
      memberCount,
      pendingActions,
      pendingDetailsMissing,
    },
    pendingActions,
  };
}

let state: ProjectsState = initialState();
let activeRefresh: object | null = null;
const inFlightApprovals = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setState(next: ProjectsState) {
  state = next;
  emit();
}

function upsertGroupFromState(roomId: string, stateRes: unknown): GroupItem {
  const existing = state.groups.find((g) => g.id === roomId);
  const base: GroupItem = existing ?? {
    id: roomId,
    name: roomId,
    status: "idle",
    pendingApprovals: 0,
    memberCount: 0,
    pendingActions: [],
  };
  const { group } = applyGroupState(base, stateRes);
  const nextGroups = existing
    ? state.groups.map((item) => (item.id === roomId ? group : item))
    : [...state.groups, group];
  setState({
    ...state,
    groups: nextGroups,
  });
  return group;
}

function isPositiveApprovalReceipt(res: unknown): {
  positive: boolean;
  result: Record<string, unknown>;
  error?: string;
} {
  if (!res || typeof res !== "object" || Array.isArray(res)) {
    return { positive: false, result: {} };
  }
  const obj = res as Record<string, unknown>;
  const nested =
    obj.result && typeof obj.result === "object" && !Array.isArray(obj.result)
      ? (obj.result as Record<string, unknown>)
      : {};
  const resultError = optionalString(nested.error) ?? optionalString(obj.error);
  const positive =
    obj.approved === true && !resultError && nested.approved !== false && nested.denied !== true;
  return {
    positive,
    result: nested,
    ...(resultError ? { error: resultError } : {}),
  };
}

function findMatchingPendingAction(
  actions: PendingGroupApproval[],
  input: SubmitGroupApprovalInput,
): PendingGroupApproval | undefined {
  const byActionId = actions.find((item) => item.actionId === input.actionId);
  if (byActionId) return byActionId;
  return actions.find(
    (item) =>
      item.memberId === input.memberId &&
      item.taskId === input.taskId &&
      (item.requestId === input.actionId ||
        (item.requestId === undefined && item.executionGeneration === input.executionGeneration)),
  );
}

export const projectsStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): ProjectsState {
    return state;
  },

  async refresh(epoch: number): Promise<void> {
    if (appManager.getEndpointEpoch() !== epoch) return;

    const flight = {};
    activeRefresh = flight;
    setState({ ...state, refreshing: true });

    const [projectsResult, groupsResult] = await Promise.allSettled([
      appManager.request<unknown>("projects.list", {}),
      appManager.request<unknown>("groups.list", {}),
    ]);

    if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== flight) {
      if (activeRefresh === flight) {
        activeRefresh = null;
        setState({ ...state, refreshing: false });
      }
      return;
    }

    let nextProjects = state.projects;
    let nextGroups = state.groups;
    let succeededCount = 0;
    const errors: string[] = [];

    let projectsToHydrate: ProjectItem[] = [];
    if (projectsResult.status === "fulfilled") {
      succeededCount++;
      nextProjects = parseProjectsList(projectsResult.value);
      projectsToHydrate = nextProjects.slice(0, MAX_PROJECT_SESSION_FETCHES);
    } else if (!isUnsupportedRpcError(projectsResult.reason)) {
      errors.push(errorMessage(projectsResult.reason));
    }

    let groupsToHydrate: GroupItem[] = [];
    if (groupsResult.status === "fulfilled") {
      succeededCount++;
      nextGroups = parseGroupsList(groupsResult.value);
      groupsToHydrate = nextGroups
        .filter((g) => g.status !== "disbanded")
        .slice(0, MAX_GROUP_STATE_FETCHES);
    } else if (!isUnsupportedRpcError(groupsResult.reason)) {
      errors.push(errorMessage(groupsResult.reason));
    }

    if (projectsToHydrate.length > 0 || groupsToHydrate.length > 0) {
      const secondaryResults = await Promise.allSettled([
        ...projectsToHydrate.map((project) =>
          appManager.request<unknown>("projects.project_sessions", { project_id: project.id }),
        ),
        ...groupsToHydrate.map((group) =>
          appManager.request<unknown>("groups.state", { room_id: group.id }),
        ),
      ]);

      if (appManager.getEndpointEpoch() !== epoch || activeRefresh !== flight) {
        if (activeRefresh === flight) {
          activeRefresh = null;
          setState({ ...state, refreshing: false });
        }
        return;
      }

      const projectSessionMap = new Map<string, string[]>();
      for (let i = 0; i < projectsToHydrate.length; i++) {
        const res = secondaryResults[i];
        if (res.status === "fulfilled") {
          const ids = parseProjectSessions(res.value);
          projectSessionMap.set(projectsToHydrate[i].id, ids);
        }
      }
      if (projectSessionMap.size > 0) {
        nextProjects = nextProjects.map((project) => {
          const hydratedIds = projectSessionMap.get(project.id);
          return hydratedIds ? { ...project, sessionIds: hydratedIds } : project;
        });
      }

      const hydratedGroups = new Map<string, GroupItem>();
      const offset = projectsToHydrate.length;
      for (let i = 0; i < groupsToHydrate.length; i++) {
        const res = secondaryResults[offset + i];
        const baseGroup = groupsToHydrate[i];
        if (res.status === "fulfilled") {
          const { group } = applyGroupState(baseGroup, res.value);
          hydratedGroups.set(group.id, group);
        }
      }
      if (hydratedGroups.size > 0) {
        nextGroups = nextGroups.map((group) => hydratedGroups.get(group.id) ?? group);
      }
    }

    activeRefresh = null;

    setState({
      ...state,
      projects: nextProjects,
      groups: nextGroups,
      refreshing: false,
      lastUpdatedAt: succeededCount > 0 ? Date.now() : state.lastUpdatedAt,
      error: succeededCount === 0 && errors.length > 0 ? errors[0] : null,
    });
  },

  async refreshGroupState(roomId: string, epoch: number): Promise<GroupItem | null> {
    if (appManager.getEndpointEpoch() !== epoch) return null;
    try {
      const stateRes = await appManager.request<unknown>("groups.state", { room_id: roomId });
      if (appManager.getEndpointEpoch() !== epoch) return null;
      return upsertGroupFromState(roomId, stateRes);
    } catch (error) {
      if (isUnsupportedRpcError(error)) return null;
      throw error;
    }
  },

  async submitGroupApproval(
    input: SubmitGroupApprovalInput,
    epoch: number,
  ): Promise<GroupApprovalOutcome> {
    if (appManager.getEndpointEpoch() !== epoch) {
      return {
        status: "stale_epoch",
        approved: false,
        reconciled: false,
        stillPending: true,
        message: "Gateway connection changed before submitting.",
      };
    }

    const roomId = optionalString(input.roomId);
    const actionId = optionalString(input.actionId);
    const memberId = optionalString(input.memberId);
    const taskId = optionalString(input.taskId);
    const executionGeneration = finiteNonNegativeInt(input.executionGeneration);
    const choice = input.choice;

    if (
      !roomId ||
      !actionId ||
      !memberId ||
      !taskId ||
      executionGeneration === null ||
      (choice !== "once" && choice !== "deny")
    ) {
      return {
        status: "invalid_request",
        approved: false,
        reconciled: false,
        stillPending: true,
        message: "Approval request details are incomplete; review room state before deciding.",
      };
    }

    const normalizedInput: SubmitGroupApprovalInput = {
      roomId,
      actionId,
      memberId,
      taskId,
      executionGeneration,
      choice,
    };

    const flightKey = approvalFlightKey(roomId, actionId);
    if (inFlightApprovals.has(flightKey)) {
      return {
        status: "in_flight",
        approved: false,
        reconciled: false,
        stillPending: true,
        message: "Submission already in progress for this action.",
      };
    }

    inFlightApprovals.add(flightKey);
    setState({
      ...state,
      inFlightApprovalKeys: Array.from(inFlightApprovals),
    });

    try {
      // Revalidate against authoritative room state before sending groups.approve
      let currentGroup: GroupItem;
      try {
        const preState = await appManager.request<unknown>("groups.state", { room_id: roomId });
        if (appManager.getEndpointEpoch() !== epoch) {
          return {
            status: "stale_epoch",
            approved: false,
            reconciled: false,
            stillPending: true,
            message: "Gateway connection changed while revalidating room state.",
          };
        }
        currentGroup = upsertGroupFromState(roomId, preState);
      } catch (err) {
        if (appManager.getEndpointEpoch() !== epoch) {
          return {
            status: "stale_epoch",
            approved: false,
            reconciled: false,
            stillPending: true,
            message: "Gateway connection changed while revalidating room state.",
          };
        }
        if (isUnsupportedRpcError(err)) {
          return {
            status: "unsupported",
            approved: false,
            reconciled: false,
            stillPending: true,
            message: "Action unavailable on this gateway.",
          };
        }
        throw err;
      }

      const matched = findMatchingPendingAction(currentGroup.pendingActions, normalizedInput);
      if (!matched) {
        return {
          status: "already_resolved",
          approved: false,
          reconciled: true,
          stillPending: false,
          message: "Request is no longer pending (it may have been resolved elsewhere).",
        };
      }

      if (matched.memberId !== memberId || matched.taskId !== taskId) {
        return {
          status: "already_resolved",
          approved: false,
          reconciled: true,
          stillPending: false,
          message: "Pending request identity changed; review the updated room state.",
        };
      }

      if (matched.executionGeneration !== executionGeneration) {
        return {
          status: "stale_generation",
          approved: false,
          reconciled: true,
          stillPending: true,
          message: `Request generation changed (reviewed ${executionGeneration}, current ${matched.executionGeneration ?? "unknown"}). Review the updated request.`,
        };
      }

      const rpcRequestId = matched.requestId ?? `group-approve-${Date.now()}-${++approveSeq}`;

      let approveRes: unknown;
      try {
        approveRes = await appManager.request<unknown>("groups.approve", {
          room_id: roomId,
          member_id: matched.memberId,
          task_id: matched.taskId,
          execution_generation: executionGeneration,
          choice,
          request_id: rpcRequestId,
        });
      } catch (error) {
        if (appManager.getEndpointEpoch() !== epoch) {
          return {
            status: "stale_epoch",
            approved: false,
            reconciled: false,
            stillPending: true,
            message: "Gateway connection changed before acknowledgment arrived.",
          };
        }
        if (isUnsupportedRpcError(error)) {
          return {
            status: "unsupported",
            approved: false,
            reconciled: false,
            stillPending: true,
            message: "Action unavailable on this gateway.",
          };
        }

        // Lost ack / transport failure: reconcile via groups.state without optimistic decrement
        const errMsg = errorMessage(error, "Acknowledgment lost");
        try {
          const postState = await appManager.request<unknown>("groups.state", { room_id: roomId });
          if (appManager.getEndpointEpoch() !== epoch) {
            return {
              status: "stale_epoch",
              approved: false,
              reconciled: false,
              stillPending: true,
              message: "Gateway connection changed during reconciliation.",
            };
          }
          const reconciledGroup = upsertGroupFromState(roomId, postState);
          const stillPending = reconciledGroup.pendingActions.some(
            (item) =>
              item.actionId === matched.actionId &&
              item.executionGeneration === executionGeneration,
          );
          return {
            status: "lost_ack",
            approved: false,
            reconciled: true,
            stillPending,
            message: stillPending
              ? `Acknowledgment lost (${errMsg}); request is still pending.`
              : `Acknowledgment lost (${errMsg}); refreshed room state shows request was resolved.`,
          };
        } catch {
          return {
            status: "lost_ack",
            approved: false,
            reconciled: false,
            stillPending: true,
            message: `Acknowledgment lost (${errMsg}) and room state could not be refreshed.`,
          };
        }
      }

      if (appManager.getEndpointEpoch() !== epoch) {
        return {
          status: "stale_epoch",
          approved: false,
          reconciled: false,
          stillPending: true,
          message: "Gateway connection changed while processing approval.",
        };
      }

      const receipt = isPositiveApprovalReceipt(approveRes);

      if (choice === "once" && receipt.positive) {
        const nextGroups = state.groups.map((group) => {
          if (group.id !== roomId) return group;
          const remaining = group.pendingActions.filter(
            (item) => item.actionId !== matched.actionId,
          );
          const nextPending = remaining.length;
          return {
            ...group,
            pendingActions: remaining,
            pendingApprovals: nextPending,
            pendingDetailsMissing: remaining.some((item) => !item.hasActionDetails),
            status: nextPending === 0 && group.status === "blocked" ? "running" : group.status,
          };
        });
        setState({
          ...state,
          groups: nextGroups,
          error: null,
        });
        return {
          status: "approved",
          approved: true,
          reconciled: true,
          stillPending: false,
          message: "Approved once.",
          result: receipt.result,
        };
      }

      // Negative receipt ({ approved: false }), ambiguous receipt, or denial:
      // never decrement optimistically — reconcile by refreshing groups.state.
      try {
        const postState = await appManager.request<unknown>("groups.state", { room_id: roomId });
        if (appManager.getEndpointEpoch() !== epoch) {
          return {
            status: "stale_epoch",
            approved: false,
            reconciled: false,
            stillPending: true,
            message: "Gateway connection changed during reconciliation.",
          };
        }
        const reconciledGroup = upsertGroupFromState(roomId, postState);
        const stillPending = reconciledGroup.pendingActions.some(
          (item) =>
            item.actionId === matched.actionId && item.executionGeneration === executionGeneration,
        );

        if (choice === "deny") {
          if (stillPending) {
            return {
              status: "rejected",
              approved: false,
              reconciled: true,
              stillPending: true,
              message:
                receipt.error ?? "Denial was not confirmed by gateway; request remains pending.",
              result: receipt.result,
            };
          }
          return {
            status: "denied",
            approved: false,
            reconciled: true,
            stillPending: false,
            message: "Request denied.",
            result: receipt.result,
          };
        }

        return {
          status: "rejected",
          approved: false,
          reconciled: true,
          stillPending,
          message:
            receipt.error ??
            (stillPending
              ? "Gateway did not approve the request; it remains pending."
              : "Gateway returned a negative receipt; room state refreshed."),
          result: receipt.result,
        };
      } catch {
        return {
          status: "ambiguous",
          approved: false,
          reconciled: false,
          stillPending: true,
          message:
            receipt.error ??
            (choice === "deny"
              ? "Denial submitted, but room state could not be refreshed to confirm."
              : "Gateway did not confirm approval and room state could not be refreshed."),
          result: receipt.result,
        };
      }
    } finally {
      inFlightApprovals.delete(flightKey);
      setState({
        ...state,
        inFlightApprovalKeys: Array.from(inFlightApprovals),
      });
    }
  },

  async stopGroup(roomId: string, epoch: number): Promise<boolean> {
    if (appManager.getEndpointEpoch() !== epoch) return false;

    const cancelId = `ops-stop-${Date.now()}-${++stopSeq}`;
    try {
      await appManager.request<unknown>("groups.stop", {
        room_id: roomId,
        cancel_id: cancelId,
      });

      if (appManager.getEndpointEpoch() !== epoch) return false;

      const nextGroups = state.groups.map((group) => {
        if (group.id !== roomId) return group;
        return {
          ...group,
          status: "stopped",
          pendingApprovals: 0,
          pendingActions: [],
          pendingDetailsMissing: false,
        };
      });

      setState({
        ...state,
        groups: nextGroups,
        error: null,
      });
      return true;
    } catch (error) {
      if (isUnsupportedRpcError(error)) return false;
      throw error;
    }
  },

  reset(): void {
    activeRefresh = null;
    inFlightApprovals.clear();
    setState(initialState());
  },
};

export function useProjectsStore(): ProjectsState {
  return useSyncExternalStore(
    projectsStore.subscribe,
    projectsStore.getSnapshot,
    projectsStore.getSnapshot,
  );
}
