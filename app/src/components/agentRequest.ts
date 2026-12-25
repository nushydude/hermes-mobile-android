/** Approval and question requests from an agent, in the shape that Chat and the Inbox both show. */
export interface AgentQuestion {
  id?: string;
  question: string;
  choices?: unknown[];
  locked?: boolean;
}

export interface AgentRequest {
  kind: "approval" | "clarify";
  command?: string;
  description?: string;
  question?: string;
  choices?: unknown[];
  multiSelect?: boolean;
  questions?: AgentQuestion[];
  /** When it stops waiting, on this phone's clock. Absent when it has no time limit. */
  expiresAt?: number;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Whether a prompt asks a question. Every other prompt asks for approval. */
export function isQuestionPrompt(prompt: unknown): boolean {
  const p = record(prompt);
  return (
    !!p.question || Array.isArray(p.questions) || String(p.kind ?? p.type ?? "").includes("clarify")
  );
}

/** Read a prompt from a session snapshot or event. Missing fields stay absent. */
export function readAgentRequest(prompt: unknown): AgentRequest {
  const p = record(prompt);
  const text = (key: "command" | "description" | "question") =>
    typeof p[key] === "string" && p[key] ? { [key]: p[key] } : {};
  const questions = (Array.isArray(p.questions) ? p.questions : [])
    .map(record)
    .filter((q) => typeof q.question === "string")
    .map((q): AgentQuestion => {
      const id = [q.id, q.qid].find((value) => typeof value === "string");
      return {
        question: q.question as string,
        ...(id ? { id: id as string } : {}),
        ...(Array.isArray(q.choices) ? { choices: q.choices } : {}),
        ...(typeof q.locked === "boolean" ? { locked: q.locked } : {}),
      };
    });
  return {
    kind: isQuestionPrompt(p) ? "clarify" : "approval",
    ...text("command"),
    ...text("description"),
    ...text("question"),
    ...(Array.isArray(p.choices) ? { choices: p.choices } : {}),
    ...(typeof p.multi_select === "boolean" ? { multiSelect: p.multi_select } : {}),
    ...(questions.length ? { questions } : {}),
    ...(typeof p.expiresAt === "number" ? { expiresAt: p.expiresAt } : {}),
  };
}

export interface RequestChoice {
  value: string;
  label: string;
}

/** The choices of a question. Each is text, or an object with a value and a label. */
export function requestChoices(raw?: unknown): RequestChoice[] {
  if (!Array.isArray(raw)) return [];
  const result: RequestChoice[] = [];
  for (const choice of raw) {
    const { value, id, label } = typeof choice === "string" ? { value: choice } : record(choice);
    const sent = String(value ?? id ?? label ?? "").trim();
    if (sent && !result.some((other) => other.value === sent))
      result.push({ value: sent, label: String(label ?? "").trim() || sent });
  }
  return result;
}

export interface ApprovalChoice extends RequestChoice {
  /** The answer that lets only this command run. */
  once: boolean;
  /** The answer outlasts this chat, so it needs a second tap. */
  permanent: boolean;
}

/** Plain names for the choices in the gateway contract, in the order they are shown. */
const KNOWN = new Map([
  ["once", "Allow once"],
  ["deny", "Deny"],
  ["session", "Allow for this chat"],
  ["always", "Always allow"],
]);
const ORDER = [...KNOWN.keys()];

/** The answers to an approval. A gateway that names none still accepts "once" and "deny". */
export function approvalChoices(raw?: unknown): ApprovalChoice[] {
  const offered = requestChoices(raw);
  const rank = ({ value }: RequestChoice) =>
    KNOWN.has(value) ? ORDER.indexOf(value) : ORDER.length;
  return (offered.length ? offered : requestChoices(["once", "deny"]))
    .map(({ value, label }) => ({
      value,
      label: KNOWN.get(value) ?? label,
      once: value === "once",
      permanent: /always|permanent|forever/i.test(`${value} ${label}`),
    }))
    .sort((a, b) => rank(a) - rank(b));
}
