import type { AgentRequest } from "./agentRequest";

const LONGEST = 2_000;
/**
 * Hermes puts the content of a file or web page in place of such a word, and the agent wrote this one.
 * With the wide sign, Hermes itself also keeps such words of others as they are.
 */
const REFERENCE = /(?<![\w/])@(?=(?:diff|staged)\b|[a-z][\w-]*:)/gi;

/**
 * The text of a side question about an approval that still waits. Hermes answers it from the messages
 * so far, which do not surely hold the request, so the text names it.
 */
export function questionAbout(request: AgentRequest, question: string): string {
  const what = (request.command || request.change?.path || request.description || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(REFERENCE, "\uff20");
  const asked = question.trim();
  if (!what) return asked;
  const quoted = what.length > LONGEST ? `${what.slice(0, LONGEST)}…` : what;
  return `${asked}\n\nThis is about the request that waits for my approval: ${quoted}`;
}

let wanted: string | null = null;
/** The answer to a side question arrives in the chat, so the Inbox opens the chat to ask one. */
export const wantToAsk = (promptId: string) => {
  wanted = promptId;
};
export function takeWantToAsk(promptId: string): boolean {
  if (wanted !== promptId) return false;
  wanted = null;
  return true;
}
