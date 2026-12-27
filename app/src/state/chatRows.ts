import type { ChatState } from "../types";

/** The parts of a chat that can be large and that the gateway can send again. */
const EMPTY = { messages: [], blocks: [], snapshot: null } satisfies Partial<ChatState>;
const PARTS = Object.keys(EMPTY) as Array<keyof typeof EMPTY>;

const rowKey = (origin: string, part: string, id: string) => `chat:${origin}/${part}/${id}`;
/** The first key of a gateway's rows, and the first key after them: "0" follows "/". */
export const chatRowRange = (origin: string): [string, string] => [
  `chat:${origin}/`,
  `chat:${origin}0`,
];
export const chatRowOrigin = (key: string) => /^chat:([a-z]+:\/\/[^/]+)\//.exec(key)?.[1];

/**
 * Takes the large parts out of the chats, so that each one has a row of its own in storage and is
 * written only when it changes. The rest holds what exists on this phone only, such as messages that
 * wait, and stays together in one row.
 */
export function splitChats(origin: string, chats: Record<string, ChatState>) {
  const rows = new Map<string, unknown>();
  const rest = Object.fromEntries(
    Object.entries(chats).map(([id, chat]) => {
      const small: Partial<ChatState> = { ...chat };
      for (const part of PARTS) {
        const value = chat[part];
        if (!value || (Array.isArray(value) && !value.length)) continue;
        rows.set(rowKey(origin, part, id), value);
        delete small[part];
      }
      return [id, small];
    }),
  );
  return { chats: rest, rows };
}

/**
 * Puts the chats together again. A part that is still in the chat itself is newer than its row.
 * `stored` tells what each row holds, or nothing for one that is not in use.
 */
export function joinChats(
  origin: string,
  chats: Record<string, Partial<ChatState>>,
  rows: Array<{ key: string; value: string }>,
) {
  const values = new Map(rows.map(({ key, value }) => [key, value]));
  const stored = new Map<string, unknown>(rows.map(({ key }) => [key, undefined]));
  const joined = Object.fromEntries(
    Object.entries(chats).map(([id, chat]) => {
      const found: Record<string, unknown> = {};
      for (const part of PARTS) {
        const key = rowKey(origin, part, id);
        if (chat[part] !== undefined || !values.has(key)) continue;
        try {
          found[part] = JSON.parse(values.get(key)!);
          stored.set(key, found[part]);
        } catch {
          // The gateway sends it again.
        }
      }
      return [id, { ...EMPTY, ...chat, ...found } as ChatState];
    }),
  );
  return { chats: joined, stored };
}
