import { jsonRpcErrorReason, type JsonRpcGatewayError } from "@hermes-mobile/protocol";
import { historyRowKey } from "../state/reducer";
import type { ChatState } from "../types";
import { describeError } from "./describeError";
import { extractUserImages } from "./images";

const object = (value: unknown): Record<string, any> =>
  value && typeof value === "object" ? (value as Record<string, any>) : {};

/** The owner's newest message. Taking it back also removes everything that came after it. */
export type OwnTurn = {
  rowId: number;
  /** The last message in the owner's place. It is a later one when Hermes started a turn itself. */
  newest: number;
  /** As the chat shows it. */
  text: string;
  /** False when sending the text again would leave something out, such as an image. */
  sendable: boolean;
  /** A correction of a running turn, or a skill: Hermes keeps more than the owner typed. */
  kind?: "steer" | "skill_invocation";
};

// Hermes writes these in the owner's place, and an older version sends them without a mark.
const FROM_HERMES =
  /^\s*\[(?:CONTEXT (?:COMPACTION|SUMMARY)|END OF PRIOR CONTEXT|IMPORTANT: (?:Background process |Shell hook wake\.))/;

/** The text of a message, and whether that is all there was to it. */
export function typedText(content: unknown): { text: string; sendable: boolean } {
  const { text, images } = extractUserImages(content);
  const typed = (Array.isArray(content) ? content : [content]).map((part) => {
    if (typeof part === "string") return part;
    const { type, text } = object(part);
    return /^(input_|output_)?text$/.test(String(type)) && typeof text === "string" ? text : null;
  });
  if (images.length || typed.includes(null)) return { text, sendable: false };
  return { text: typed.join(""), sendable: !!text.trim() };
}

/** Null when the chat shows no message of the owner that can be taken back. */
export function lastOwnTurn(rows: readonly unknown[]): OwnTurn | null {
  let newest: number | undefined;
  for (let index = rows.length - 1; index >= 0; index--) {
    const { role, row_id, row_kind, display_kind, text: shown, content } = object(rows[index]);
    // Hermes has only a summary of what came before this.
    if (row_kind === "compaction") return null;
    if (role !== "user" || !Number.isSafeInteger(row_id)) continue;
    newest ??= row_id as number;
    if (display_kind && display_kind !== "steer" && display_kind !== "skill_invocation") continue;
    const { text, sendable } = typedText(shown ?? content);
    if (FROM_HERMES.test(text)) continue;
    return {
      rowId: row_id,
      newest,
      text,
      sendable,
      ...(display_kind ? { kind: display_kind } : {}),
    };
  }
  return null;
}

/** Whether nothing was added to the chat between the two, by the owner or by Hermes itself. */
export const sameTurn = (
  a: Pick<OwnTurn, "rowId" | "newest"> | null,
  b: Pick<OwnTurn, "rowId" | "newest"> | null,
): boolean => a?.rowId === b?.rowId && a?.newest === b?.newest;

/** The turn, when this message is part of it. Later messages have higher numbers. */
export const turnOf = (turn: OwnTurn | null, rowId: unknown): OwnTurn | null =>
  turn && typeof rowId === "number" && rowId >= turn.rowId ? turn : null;

/** The chat without the turn that starts at this row. The same chat when it shows none of it. */
export function withoutTurn(chat: ChatState, rowId: unknown): ChatState {
  const localMessages = chat.localMessages.filter(
    (local) => !local.row_ids?.some((id) => id >= Number(rowId)),
  );
  const start = chat.messages.findIndex((row) => historyRowKey(row) === `row:${rowId}`);
  if (start < 0)
    return localMessages.length === chat.localMessages.length ? chat : { ...chat, localMessages };
  return {
    ...chat,
    messages: chat.messages.slice(0, start),
    localMessages,
    liveText: "",
    blocks: [],
    partialUnavailable: false,
    moaStatus: null,
  };
}

export const WORKING = "Hermes is still working in this chat. Try again when it has finished.";
export const MOVED_ON = "This chat has just changed. Look at the last message, then try again.";
/** Why Hermes did not take a turn back, in words for the owner. */
export function undoRefusal(error: JsonRpcGatewayError): string {
  const reason = jsonRpcErrorReason(error);
  const detail = String(object(error.data).detail ?? "");
  if (reason === "session_busy") return WORKING;
  if (detail.startsWith("compacted:"))
    return "Hermes has only a summary of this message now, so it can't be taken back.";
  if (
    reason === "revision_conflict" ||
    reason === "stale_generation" ||
    reason === "invalid_params"
  )
    return MOVED_ON;
  return describeError(error);
}
