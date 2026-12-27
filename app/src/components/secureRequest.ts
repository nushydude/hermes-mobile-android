import type { AppState, SecureRequest } from "../types";
import { visibleText } from "./agentText";

/** More than this at a time are declined. Each one raises an alert and covers the app. */
export const MOST_SECURE_REQUESTS = 5;

/** Agent text without blank runs that push it out of view or characters that reorder it. */
const text = (value: unknown) =>
  typeof value === "string"
    ? visibleText(value)
        .replace(/\r\n?/g, "\n")
        .replace(/\n\s*\n/g, "\n")
        .trim()
    : "";
const line = (value: unknown) => text(value).replace(/\s+/g, " ");

/** Name the chat that asks, so the owner can tell which agent will use the answer. */
export function secureRequestChat(
  request: SecureRequest,
  { sessions, chats }: Pick<AppState, "sessions" | "chats">,
): string {
  const id = request.params.session_id;
  const row = sessions.find((session) => session.id === id);
  const chat = typeof id === "string" ? chats[id] : undefined;
  const info = chat?.snapshot?.info as { title?: unknown } | undefined;
  const title = line(row?.title) || line(info?.title);
  if (title) return title;
  return row || chat ? "Untitled chat" : "A chat that is not in your list";
}

const MESSAGE = "Message from the agent";

export interface SecureRequestText {
  heading: string;
  /** Hint inside the empty field. */
  field: string;
  details: Array<{ label: string; value: string; code?: boolean }>;
}

/** What is being asked for. The values are the agent's own claims: show them apart from app text. */
export function describeSecureRequest({ method, params }: SecureRequest): SecureRequestText {
  const detail = (label: string, value: string, code = false) =>
    value ? [{ label, value, ...(code ? { code } : {}) }] : [];
  if (method === "sudo")
    return {
      heading: "PC password requested",
      field: "PC password",
      details: text(params.command)
        ? detail("Command", text(params.command), true)
        : [{ label: "Command", value: "Hermes did not say which command needs it." }],
    };
  if (method === "vault.code")
    return {
      heading: "2FA code requested",
      field: "Code",
      details: [...detail("Site", line(params.site)), ...detail(MESSAGE, text(params.hint))],
    };
  return {
    heading: "Secret requested",
    field: "Value",
    details: [
      ...detail("Name", line(params.env_var), true),
      ...detail(MESSAGE, text(params.prompt)),
    ],
  };
}
