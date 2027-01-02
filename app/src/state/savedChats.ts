import { withoutImageBytes } from "../components/images";
import type { ChatState } from "../types";

// Rows and events are replaced, never changed, so each one is searched once.
const checked = new WeakMap<object, unknown>();

function strip<T>(value: T): T {
  if (typeof value === "string") return withoutImageBytes(value) as T;
  if (!value || typeof value !== "object") return value;
  if (checked.has(value)) return checked.get(value) as T;
  let copy: Record<string, unknown> | null = null;
  for (const [key, item] of Object.entries(value)) {
    const next = strip(item);
    if (next === item) continue;
    copy ??= (Array.isArray(value) ? [...value] : { ...value }) as Record<string, unknown>;
    copy[key] = next;
  }
  const result = copy ?? value;
  checked.set(value, result);
  return result as T;
}

/**
 * The chats to save on the phone: without the bytes of inline images, which the gateway keeps, and
 * without the result of a slash command, which is about the moment it was given.
 */
export function savedChats(chats: Record<string, ChatState>): Record<string, ChatState> {
  return Object.fromEntries(
    Object.entries(chats).map(([id, chat]) => [
      id,
      {
        ...chat,
        messages: strip(chat.messages),
        blocks: strip(chat.blocks),
        liveText: strip(chat.liveText),
        ...(chat.btwReplies && {
          btwReplies: chat.btwReplies.filter((reply) => reply.kind !== "command"),
        }),
      },
    ]),
  );
}
