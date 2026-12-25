import type { ChatState } from "../types";

const LONGEST = 20_000;
/** What a slash command answered. Hermes can add a warning or a notice to its output. */
export function commandText(result: unknown): string {
  const { output, warning, notice, lines, summary, message, compressed } = (result ?? {}) as Record<
    string,
    unknown
  >;
  // Compress reports what it did, or for a preview would do, in fields of its own.
  const { headline, token_line, note } = (summary ?? {}) as Record<string, unknown>;
  const report = [headline, token_line, note, ...(Array.isArray(lines) ? lines : [lines])];
  const text = [
    report.filter((line) => typeof line === "string").join("\n"),
    output,
    message,
    warning,
    notice,
  ]
    .filter((part): part is string => typeof part === "string" && !!part.trim())
    .map((part) => part.trimEnd())
    .join("\n\n");
  return text.length > LONGEST
    ? `${text.slice(0, LONGEST)}…`
    : text || (compressed === false ? "Nothing was compressed" : "Done");
}
/** The chat with this result, in place of the one of the command before it. */
export function withCommandResult(chat: ChatState, command: string, text: string): ChatState {
  const replies = chat.btwReplies ?? [];
  const last = replies.find((reply) => reply.kind === "command");
  const id = `command-${Number(last?.id.slice("command-".length) ?? 0) + 1}`;
  return {
    ...chat,
    btwReplies: [
      ...replies.filter((reply) => reply !== last).slice(-9),
      { id, text, ok: true, kind: "command", command },
    ],
  };
}
