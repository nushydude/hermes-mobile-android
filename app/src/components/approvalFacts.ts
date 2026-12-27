/** Something about an approval that Hermes says beside the command. */
export interface ApprovalFact {
  label: string;
  value: string;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const line = (value: unknown) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
const names = (value: unknown) => (Array.isArray(value) ? value : []).map(line).filter(Boolean);
/** The agent can choose these, so none may be left out or pass for words of the app. */
const list = (items: string[]) =>
  items.length > 1 ? items.map((item) => `\n• ${item}`).join("") : (items[0] ?? "");

const PLACES: Record<string, string> = {
  local: "The PC that runs Hermes",
  device: "Your own computer, through Hermes Desktop",
  docker: "A Docker container",
  ssh: "Another computer, through SSH",
};
const READ_ONLY = " (read-only)";
function place(runsOn: unknown, facts: unknown): ApprovalFact[] {
  const name = line(runsOn);
  if (!name) return [];
  const { availability, mounts, network } = record(facts);
  const { scope, paths, host_access } = record(mounts);
  const parts = [
    (PLACES[name] ?? name) + (host_access === true ? " that can reach files of the PC" : ""),
  ];
  let files = "";
  if (availability === "unavailable") parts.push("It is not connected now");
  // What a command can reach on a whole computer needs no words.
  if (name !== "local" && name !== "device") {
    if (scope === "listed") {
      const all = names(paths);
      const open = all.filter((path) => !path.endsWith(READ_ONLY));
      const closed = all.length - open.length;
      files = list([...open, ...(closed ? [`${closed} that it can only read`] : [])]) || "None";
    } else if (scope === "unknown") parts.push("Hermes does not know which files it can reach");
    const { policy } = record(network);
    if (policy === "off") parts.push("No network");
    else if (policy === "on" || policy === "unrestricted") parts.push("With network");
  }
  return [
    { label: "Runs on", value: parts.join(". ") },
    { label: "Folders and files in it", value: files },
  ];
}

const ACTIONS: Record<string, { does: string; whom: string; nobody?: string }> = {
  send: { does: "Sends something", whom: "To", nobody: "Someone that Hermes could not name" },
  draft: { does: "Writes a draft", whom: "To" },
  delete: { does: "Deletes something", whom: "Of" },
};
function effect(value: unknown): ApprovalFact[] {
  const { action, recipients, account, reversible, unreadable } = record(value);
  if (typeof action !== "string" || !Object.hasOwn(ACTIONS, action)) return [];
  const { does, whom, nobody = "" } = ACTIONS[action];
  const undo =
    reversible === false ? ". This cannot be undone" : reversible === true ? ". Can be undone" : "";
  return [
    { label: "What it does", value: does + undo },
    { label: whom, value: list(names(recipients)) || nobody },
    { label: "Account", value: line(account) },
    { label: "Hermes could not read", value: list(names(unreadable)) },
  ];
}

export function approvalFacts(prompt: Record<string, unknown>): ApprovalFact[] {
  return [
    ...effect(prompt.effect),
    ...place(prompt.runs_on, prompt.boundary),
    { label: "Why Hermes asks", value: line(prompt.why) },
  ].filter(({ value }) => value);
}

/** One of several scheduled jobs that a single approval creates. */
export interface ApprovalJob {
  index: number;
  name: string;
  summary: string;
}
export function approvalJobs(value: unknown): ApprovalJob[] {
  return (Array.isArray(value) ? value : [])
    .map(record)
    .flatMap(({ index, name, summary }) =>
      typeof index === "number" && Number.isInteger(index)
        ? [{ index, name: line(name) || `Job ${index}`, summary: line(summary) }]
        : [],
    );
}
