import { JsonRpcGatewayError, jsonRpcErrorReason } from "@hermes-mobile/protocol";
import type { ChatState, QueuedDraft, QueuedEdit } from "../types";
import { userSubmissionId } from "./reducer";

const REFUSALS: Record<string, string> = {
  admission_started: "Hermes had already started the original message.",
  not_found: "The original message is no longer in the queue.",
  queue_full: "The queue is full. Try again when a message has finished.",
  unsupported_control: "This message cannot be edited while it is queued.",
};

/** Why the gateway refused an edit. The edited text stays on the phone in every case. */
export function queuedEditRefusal(error: unknown): { error: string; reason?: string } {
  const reason = error instanceof JsonRpcGatewayError ? jsonRpcErrorReason(error) : undefined;
  return typeof reason === "string" && Object.hasOwn(REFUSALS, reason)
    ? { error: REFUSALS[reason], reason }
    : { error: "The gateway rejected this edit. Copy it to the draft or discard it." };
}

/** True when the message that an edit was for has left the queue, so a retry cannot succeed. */
export const originalLeftQueue = (edit: QueuedEdit) =>
  edit.reason === "admission_started" || edit.reason === "not_found";

const field = (value: unknown, key: string) =>
  value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;

/**
 * The chat after the gateway accepted an edit. The gateway cancels the original and admits the edit
 * as a new message at the back of the queue, so the phone's own copy and the queue row follow it.
 * On a retry after a lost reply, the edit may already have run and be in the transcript.
 */
export function withAcceptedEdit(chat: ChatState, edit: QueuedEdit, receipt: unknown): ChatState {
  const admission = field(receipt, "admission_id");
  const admission_id = typeof admission === "string" && admission ? admission : undefined;
  const isOriginal = (row: ChatState["localMessages"][number]) =>
    row.admission_id === edit.admission_id || row.submission_id === edit.submission_id;
  const finished = field(receipt, "status") === "terminal";
  const inTranscript = chat.messages.some((row) => userSubmissionId(row) === edit.submission_id);
  const locals = chat.localMessages ?? [];
  const localMessages = !locals.some(isOriginal)
    ? locals
    : inTranscript
      ? locals.filter((row) => !isOriginal(row))
      : locals
          .map((row) => {
            if (!isOriginal(row)) return row;
            const { admission_id: _old, row_ids: _rows, ...rest } = row;
            return {
              ...rest,
              submission_id: edit.submission_id,
              text: edit.text,
              enqueue_order: edit.enqueue_order,
              status: finished ? ("completed" as const) : ("accepted" as const),
              ...(admission_id ? { admission_id } : {}),
            };
          })
          .sort((a, b) => a.enqueue_order - b.enqueue_order);
  // A queue without the original is newer than this receipt and already right.
  const original = (chat.pending ?? []).find(
    (row) => field(row, "admission_id") === edit.admission_id,
  );
  if (!original || !admission_id) return { ...chat, localMessages };
  const pending = chat.pending.filter((row) => row !== original);
  if (!pending.some((row) => field(row, "admission_id") === admission_id))
    pending.push({
      ...(original as Record<string, unknown>),
      admission_id,
      text: edit.text,
      status: field(receipt, "status") ?? "queued",
    });
  return { ...chat, localMessages, pending };
}

/** Open edits read from the phone's storage, without any that are damaged. */
export function savedQueuedDrafts(value: unknown): Record<string, QueuedDraft> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).flatMap(([id, draft]) => {
      const [admission_id, original, text] = ["admission_id", "original", "text"].map((key) =>
        field(draft, key),
      );
      return typeof admission_id === "string" &&
        admission_id &&
        typeof original === "string" &&
        typeof text === "string"
        ? [[id, { admission_id, original, text }]]
        : [];
    }),
  );
}
