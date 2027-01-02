import MarkdownIt, { type MarkdownIt as MarkdownItInstance } from "markdown-it";

let markdown: MarkdownItInstance | null = null;
function getMarkdown(): MarkdownItInstance {
  if (!markdown) markdown = new MarkdownIt({ html: true });
  return markdown;
}
function compact(value: string, limit: number) {
  const characters = Array.from(
    value
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
      .replace(/\s+/gu, " ")
      .trim(),
  );
  return characters.length > limit
    ? `${characters.slice(0, limit - 1).join("")}…`
    : characters.join("");
}
function preview(value: unknown): string {
  if (typeof value !== "string") return "";
  const words: string[] = [];
  for (const token of getMarkdown().parse(value.slice(0, 16000), {})) {
    if (token.type === "fence" || token.type === "code_block") words.push(" [Code in chat] ");
    if (token.type !== "inline") continue;
    for (const child of token.children ?? []) {
      if (child.type === "text" || child.type === "code_inline") words.push(child.content);
      else if (child.type === "image") words.push(" [Image] ");
      else if (child.type === "softbreak" || child.type === "hardbreak") words.push(" ");
    }
    words.push(" ");
  }
  return compact(words.join(""), 600);
}
export function subagentTaskNotification(payload: Record<string, unknown>, sessionTitle: unknown) {
  const session = typeof sessionTitle === "string" ? compact(sessionTitle.slice(0, 1000), 80) : "";
  const rawStatus = payload.status;
  const failed = rawStatus === "failed" || rawStatus === "error" || rawStatus === "timeout";
  const stopped = rawStatus === "interrupted";
  const status = failed ? "Task failed" : stopped ? "Task stopped" : "Task finished";
  const goal = typeof payload.goal === "string" ? compact(payload.goal.slice(0, 1000), 80) : "";
  const summary = preview(payload.summary);
  let detail: string;
  if (goal && summary) detail = `${goal} — ${summary}`;
  else if (goal) detail = goal;
  else if (summary) detail = summary;
  else if (failed) detail = "A background task failed. Open the conversation for details.";
  else if (stopped) detail = "A background task was stopped. Open the conversation to review.";
  else detail = "Open the conversation to see the task result.";
  return {
    title: `${session || "Your chat"} · ${status}`,
    body: compact(detail, 180),
    expanded: compact(detail, 600),
  };
}
/** Only final reply text, clarification questions, and bounded task summaries become previews; never reasoning, commands, or raw risky outputs. */
export function notificationText(
  type: string,
  payload: Record<string, unknown>,
  sessionTitle: unknown,
) {
  if (type === "subagent.complete") return subagentTaskNotification(payload, sessionTitle);
  const session = typeof sessionTitle === "string" ? compact(sessionTitle.slice(0, 1000), 80) : "";
  let status: string, detail: string;
  if (type === "approval.request") {
    status = "Approval needed";
    detail = "Hermes needs your permission before continuing. Open this chat to review.";
  } else if (type === "secure.request") {
    status = "Input needed";
    detail = "Hermes needs a password, secret or code. Open the app to see what it is for.";
  } else if (type === "clarify.request") {
    status = "Your answer is needed";
    detail =
      preview(payload.question) || "Hermes has a question for you. Open this chat to answer.";
  } else if (type === "tool.output_risk") {
    status = "Security warning";
    const rawTool =
      typeof payload.tool_name === "string"
        ? payload.tool_name
        : typeof payload.tool === "string"
          ? payload.tool
          : typeof payload.name === "string"
            ? payload.name
            : "";
    const tool = rawTool ? compact(rawTool.slice(0, 200), 40) : "";
    const rawLevel =
      typeof payload.risk_level === "string"
        ? payload.risk_level
        : typeof payload.level === "string"
          ? payload.level
          : typeof payload.severity === "string"
            ? payload.severity
            : "";
    const level = rawLevel ? compact(rawLevel.slice(0, 100), 24) : "";
    if (tool && level) detail = `${tool} flagged ${level} risk output. Open this chat to review.`;
    else if (tool) detail = `${tool} flagged risky output. Open this chat to review.`;
    else if (level) detail = `Tool flagged ${level} risk output. Open this chat to review.`;
    else detail = "A tool flagged risky output. Open this chat to review.";
  } else if (payload.status === "interrupted") {
    status = "Task stopped";
    detail = "This turn was stopped. Open the chat to continue.";
  } else if (payload.status && payload.status !== "complete") {
    status = "Couldn’t finish";
    detail = "Hermes couldn’t finish this turn. Open the chat for details.";
  } else {
    status = "Reply ready";
    detail = preview(payload.text) || "Hermes has finished. Open this chat to see the result.";
  }
  return {
    title: `${session || "Your chat"} · ${status}`,
    body: compact(detail, 180),
    expanded: detail,
  };
}

/** Notifee interprets Android title/body HTML. Display model and session text literally. */
export function notificationLiteral(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
