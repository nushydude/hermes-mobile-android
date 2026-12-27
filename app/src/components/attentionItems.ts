import type { FleetApprovalItem } from "../state/fleetStore";
import type { ChatState, SessionRow } from "../types";
import { readAgentRequest, type AgentRequest } from "./agentRequest";

/** A request that waits for the owner, from any chat. */
export interface AttentionItem extends AgentRequest {
  sessionId: string;
  sessionTitle: string;
  promptId: string;
  executionGeneration?: number;
  origin?: string;
  source?: "canonical" | "legacy";
  verified?: boolean;
  stale?: boolean;
  lastCheckedAt?: number | null;
}

export const attentionItemKey = (item: AttentionItem) => `${item.sessionId}:${item.promptId}`;

const generation = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

/** The least time first, then the requests without a limit in the order given. */
function byTimeLeft(items: AttentionItem[]): AttentionItem[] {
  return items.sort((a, b) => {
    const [left, right] = [a.expiresAt ?? Infinity, b.expiresAt ?? Infinity];
    return left === right ? 0 : left - right;
  });
}

/**
 * The requests of every chat that is on the phone, and the ones that a check of the others found.
 * The most urgent one is first.
 */
export function attentionItems({
  chats,
  sessions,
  pendingTitles,
  approvals,
  origin,
}: {
  chats: Readonly<Record<string, ChatState | undefined>>;
  sessions: readonly Pick<SessionRow, "id" | "title">[];
  pendingTitles: Readonly<Record<string, string>>;
  approvals: readonly FleetApprovalItem[];
  origin?: string;
}): AttentionItem[] {
  const titles = new Map(sessions.map((row) => [row.id, row.title]));
  const titleFor = (id: string) => pendingTitles[id] ?? (titles.get(id) || "Untitled chat");
  const merged = new Map<string, AttentionItem>();
  for (const [sessionId, chat] of Object.entries(chats)) {
    for (const raw of chat?.prompts ?? []) {
      if (!raw || typeof raw !== "object") continue;
      const prompt = raw as Record<string, unknown>;
      const promptId = String(prompt.prompt_id ?? prompt.id ?? "").trim();
      if (!promptId) continue;
      const executionGeneration =
        generation(prompt.execution_generation) ?? generation(chat?.snapshot?.execution_generation);
      merged.set(`${sessionId}:${promptId}`, {
        sessionId,
        sessionTitle: titleFor(sessionId),
        promptId,
        ...readAgentRequest(prompt),
        ...(executionGeneration !== undefined ? { executionGeneration } : {}),
        origin,
        source: "canonical",
        verified: executionGeneration !== undefined && !!chat?.snapshot,
        stale: false,
      });
    }
  }
  for (const entry of approvals) {
    const key = `${entry.session_id}:${entry.prompt_id}`;
    const existing = merged.get(key);
    // What the chat holds is newer than the check, which only fills the gaps.
    merged.set(
      key,
      existing
        ? {
            ...existing,
            command: existing.command ?? entry.command,
            description: existing.description ?? entry.description,
            question: existing.question ?? entry.question,
            choices: existing.choices ?? entry.choices,
            multiSelect: existing.multiSelect ?? entry.multi_select,
            questions: existing.questions ?? entry.questions,
            facts: existing.facts ?? entry.facts,
            change: existing.change ?? entry.change,
            jobs: existing.jobs ?? entry.jobs,
            executionGeneration: existing.executionGeneration ?? entry.execution_generation,
            origin: existing.origin ?? entry.origin ?? origin,
            lastCheckedAt: entry.lastCheckedAt ?? null,
          }
        : {
            sessionId: entry.session_id,
            sessionTitle: titleFor(entry.session_id),
            promptId: entry.prompt_id,
            kind: entry.kind,
            command: entry.command,
            description: entry.description,
            question: entry.question,
            choices: entry.choices,
            multiSelect: entry.multi_select,
            questions: entry.questions,
            facts: entry.facts,
            change: entry.change,
            jobs: entry.jobs,
            executionGeneration: entry.execution_generation,
            origin: entry.origin ?? origin,
            source: entry.source ?? "legacy",
            verified: entry.verified ?? false,
            stale: entry.stale ?? false,
            lastCheckedAt: entry.lastCheckedAt ?? null,
          },
    );
  }
  return byTimeLeft([...merged.values()]);
}

/**
 * The items in the order of `shown`, then the new ones. An open list must not put another request
 * under a finger that is about to answer.
 */
export function keepOrder(
  shown: readonly string[],
  items: readonly AttentionItem[],
): AttentionItem[] {
  const place = (item: AttentionItem) => {
    const index = shown.indexOf(attentionItemKey(item));
    return index < 0 ? shown.length : index;
  };
  return [...items].sort((a, b) => place(a) - place(b));
}
