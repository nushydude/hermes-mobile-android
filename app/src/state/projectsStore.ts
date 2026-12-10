import { useSyncExternalStore } from "react";
import { appManager } from "./index";

export interface ProjectItem {
  id: string;
  name: string;
  cwd?: string;
  sessionIds: string[];
}

export interface GroupItem {
  id: string;
  name: string;
  status: string;
  pendingApprovals: number;
  memberCount: number;
}

export interface ProjectsState {
  projects: ProjectItem[];
  groups: GroupItem[];
  refreshing: boolean;
  lastUpdatedAt: number | null;
  error: string | null;
}

interface PendingGroupApproval {
  memberId: string;
  taskId: string;
  executionGeneration: number;
  requestId: string;
}

const MAX_PROJECT_SESSION_FETCHES = 12;
const MAX_GROUP_STATE_FETCHES = 12;

let approveSeq = 0;
let stopSeq = 0;

function initialState(): ProjectsState {
  return {
    projects: [],
    groups: [],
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

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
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

function parsePendingApprovals(driverStatus: Record<string, unknown>): PendingGroupApproval[] {
  const actions = driverStatus.pending_actions;
  if (!Array.isArray(actions)) return [];
  const parsed: PendingGroupApproval[] = [];
  for (const action of actions) {
    if (!action || typeof action !== "object" || Array.isArray(action)) continue;
    const row = action as Record<string, unknown>;
    const kind = optionalString(row.kind);
    if (kind !== "approval") continue;

    const memberId = optionalString(row.member_id) ?? "";
    const taskId = optionalString(row.task_id) ?? "";
    const executionGeneration = nonNegativeInt(row.execution_generation);
    const requestId =
      optionalString(row.request_id) ??
      optionalString(row.approval_id) ??
      optionalString(row.prompt_id) ??
      `group-approve-${Date.now()}-${++approveSeq}`;

    parsed.push({
      memberId,
      taskId,
      executionGeneration,
      requestId,
    });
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
    });
  }
  return groups;
}

function applyGroupState(
  base: GroupItem,
  raw: unknown,
): { group: GroupItem; pendingActions: PendingGroupApproval[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { group: base, pendingActions: [] };
  }
  const res = raw as Record<string, unknown>;
  let memberCount = base.memberCount;
  let name = base.name;
  let disbanded = base.status === "disbanded";

  if (res.room && typeof res.room === "object" && !Array.isArray(res.room)) {
    const room = res.room as Record<string, unknown>;
    name = optionalString(room.name) ?? name;
    if (Array.isArray(room.members)) memberCount = room.members.length;
    if (typeof room.disbanded_at === "number" && Number.isFinite(room.disbanded_at)) {
      disbanded = true;
    }
  }

  let status = disbanded ? "disbanded" : base.status;
  let pendingApprovals = base.pendingApprovals;
  let pendingActions: PendingGroupApproval[] = [];

  if (
    res.driver_status &&
    typeof res.driver_status === "object" &&
    !Array.isArray(res.driver_status)
  ) {
    const driver = res.driver_status as Record<string, unknown>;
    pendingActions = parsePendingApprovals(driver);
    pendingApprovals = pendingActions.length;

    if (!disbanded) {
      if (pendingApprovals > 0 || driver.blocked === true) {
        status = "blocked";
      } else if (driver.working === true || driver.running === true) {
        status = "running";
      } else {
        status = "idle";
      }
    }
  }

  return {
    group: {
      ...base,
      name,
      status,
      pendingApprovals,
      memberCount,
    },
    pendingActions,
  };
}

let state: ProjectsState = initialState();
let activeRefresh: object | null = null;
let pendingApprovalMap = new Map<string, PendingGroupApproval[]>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setState(next: ProjectsState) {
  state = next;
  emit();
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
    let nextPendingMap = new Map(pendingApprovalMap);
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
      nextPendingMap = new Map();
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
          const { group, pendingActions } = applyGroupState(baseGroup, res.value);
          hydratedGroups.set(group.id, group);
          if (pendingActions.length > 0) {
            nextPendingMap.set(group.id, pendingActions);
          }
        }
      }
      if (hydratedGroups.size > 0) {
        nextGroups = nextGroups.map((group) => hydratedGroups.get(group.id) ?? group);
      }
    }

    activeRefresh = null;
    pendingApprovalMap = nextPendingMap;

    setState({
      ...state,
      projects: nextProjects,
      groups: nextGroups,
      refreshing: false,
      lastUpdatedAt: succeededCount > 0 ? Date.now() : state.lastUpdatedAt,
      error: succeededCount === 0 && errors.length > 0 ? errors[0] : null,
    });
  },

  async approveGroup(roomId: string, epoch: number): Promise<boolean> {
    if (appManager.getEndpointEpoch() !== epoch) return false;

    let queue = pendingApprovalMap.get(roomId) ?? [];
    if (queue.length === 0) {
      try {
        const stateRes = await appManager.request<unknown>("groups.state", { room_id: roomId });
        if (appManager.getEndpointEpoch() !== epoch) return false;
        const base = state.groups.find((g) => g.id === roomId) ?? {
          id: roomId,
          name: roomId,
          status: "blocked",
          pendingApprovals: 1,
          memberCount: 0,
        };
        const { pendingActions } = applyGroupState(base, stateRes);
        queue = pendingActions;
        if (queue.length > 0) {
          pendingApprovalMap.set(roomId, queue);
        }
      } catch (err) {
        if (isUnsupportedRpcError(err)) return false;
        throw err;
      }
    }

    if (appManager.getEndpointEpoch() !== epoch) return false;

    const target = queue.find((item) => item.memberId.length > 0 && item.taskId.length > 0);
    if (!target) {
      pendingApprovalMap.delete(roomId);
      return false;
    }

    try {
      await appManager.request<unknown>("groups.approve", {
        room_id: roomId,
        member_id: target.memberId,
        task_id: target.taskId,
        execution_generation: target.executionGeneration,
        choice: "once",
        request_id: target.requestId,
      });

      if (appManager.getEndpointEpoch() !== epoch) return false;

      const remaining = queue.filter((item) => item !== target);
      if (remaining.length > 0) {
        pendingApprovalMap.set(roomId, remaining);
      } else {
        pendingApprovalMap.delete(roomId);
      }

      const nextGroups = state.groups.map((group) => {
        if (group.id !== roomId) return group;
        const nextPending = Math.max(0, group.pendingApprovals - 1);
        return {
          ...group,
          pendingApprovals: nextPending,
          status: nextPending === 0 && group.status === "blocked" ? "running" : group.status,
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

  async stopGroup(roomId: string, epoch: number): Promise<boolean> {
    if (appManager.getEndpointEpoch() !== epoch) return false;

    const cancelId = `ops-stop-${Date.now()}-${++stopSeq}`;
    try {
      await appManager.request<unknown>("groups.stop", {
        room_id: roomId,
        cancel_id: cancelId,
      });

      if (appManager.getEndpointEpoch() !== epoch) return false;

      pendingApprovalMap.delete(roomId);
      const nextGroups = state.groups.map((group) => {
        if (group.id !== roomId) return group;
        return {
          ...group,
          status: "stopped",
          pendingApprovals: 0,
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
    pendingApprovalMap = new Map();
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
