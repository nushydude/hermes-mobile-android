import type { OpsProcess } from "../state/opsStore";
import type { PendingGroupApproval } from "../state/projectsStore";

export interface SessionStopConfirmation {
  title: string;
  message: string;
  confirmLabel: string;
  sessionDisplay: string;
  commands: string[];
}

export function formatSessionLabel(sessionId: string, sessionTitle?: string): string {
  const cleanTitle = sessionTitle?.trim();
  return cleanTitle && cleanTitle !== sessionId ? `${cleanTitle} (${sessionId})` : sessionId;
}

export function buildSessionStopConfirmation(
  target: OpsProcess,
  allProcesses: OpsProcess[],
  options: {
    inventoryPartial?: boolean;
    stale?: boolean;
    sessionTitle?: string;
  } = {},
): SessionStopConfirmation {
  const sessionTitle = options.sessionTitle ?? target.sessionTitle;
  const sessionDisplay = formatSessionLabel(target.sessionId, sessionTitle);
  const sessionProcs = allProcesses.filter((proc) => proc.sessionId === target.sessionId);
  const listed = sessionProcs.length > 0 ? sessionProcs : [target];
  const commands = listed.map((proc) => {
    const identity = proc.pid !== null ? `PID ${proc.pid}` : `ID ${proc.id}`;
    return `${proc.command} (${identity})`;
  });

  const lines = [
    `Stop all background processes in session ${sessionDisplay}?`,
    "",
    `Known commands in this session (${commands.length}):`,
    ...commands.map((line) => `• ${line}`),
  ];

  if (options.inventoryPartial || options.stale) {
    lines.push(
      "",
      "Inventory notice: Process list is partial or stale — additional unlisted processes in this session may also be stopped.",
    );
  }

  return {
    title: "Stop session processes?",
    message: lines.join("\n"),
    confirmLabel: "Stop session processes",
    sessionDisplay,
    commands,
  };
}

export function canApproveRoomAction(item: PendingGroupApproval): boolean {
  return (
    item.hasActionDetails &&
    item.memberId.trim().length > 0 &&
    item.taskId.trim().length > 0 &&
    item.executionGeneration !== null
  );
}

export function formatRoomMemberDisplay(item: PendingGroupApproval): string {
  if (!item.memberId) return "Missing member ID";
  return item.memberLabel && item.memberLabel !== item.memberId
    ? `${item.memberLabel} (${item.memberId})`
    : item.memberId;
}

export function formatRoomActionPreview(item: PendingGroupApproval): string | null {
  return item.commandPreview ?? item.tool ?? item.description ?? null;
}

export function formatCronToggleError(error: unknown, targetEnabled: boolean): string {
  const verb = targetEnabled ? "resume" : "pause";
  const reason =
    error instanceof Error && error.message.trim().length > 0
      ? error.message.trim()
      : typeof error === "string" && error.trim().length > 0
        ? error.trim()
        : "Gateway request failed";
  return `Could not ${verb}: ${reason}`;
}
