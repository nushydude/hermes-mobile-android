/** Hermes looks at this many of the last used chats. The whole list would take a PC much longer. */
export const CHAT_USAGE_LIMIT = 200;

export interface UsageAmount {
  tokens: number;
  /** In US dollars; null when Hermes knows of no cost. */
  cost: number | null;
  /** At least a part of the cost is an estimate by Hermes. */
  estimated: boolean;
  /** Hermes reports less than was used. */
  partial?: true;
}
export interface ChatUsageRow extends UsageAmount {
  id: string;
  title: string;
  model?: string;
}
export interface ProjectUsageRow extends UsageAmount {
  id: string;
  name: string;
  chats: number;
}
export interface ChatUsage {
  /** Most tokens first. Chats and projects that used nothing are left out. */
  chats: ChatUsageRow[];
  projects: ProjectUsageRow[];
  total: UsageAmount;
  /** The chats that were looked at, with or without usage. */
  counted: number;
}

type Fields = Record<string, unknown>;

const fields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const amount = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function add(rows: UsageAmount[]): UsageAmount {
  const cost = rows.reduce((sum, row) => sum + (row.cost ?? 0), 0);
  return {
    tokens: rows.reduce((sum, row) => sum + row.tokens, 0),
    cost: cost || null,
    estimated: rows.some((row) => row.estimated),
    ...(rows.some((row) => row.partial) ? { partial: true } : {}),
  };
}

function parseChat(raw: unknown): ChatUsageRow | null {
  const row = fields(raw);
  const id = text(row.id);
  if (!id) return null;
  const actual = amount(row.actual_cost_usd);
  const cost = actual || amount(row.estimated_cost_usd);
  const model = text(row.model);
  return {
    id,
    title: text(row.title) || text(row.preview).split("\n")[0] || "Untitled chat",
    tokens: amount(row.input_tokens) + amount(row.output_tokens),
    cost: cost || null,
    estimated: !actual && cost > 0,
    // Hermes continues a compressed chat under a new ID, but it reports the usage of the first part only.
    ...(list(row._lineage_ids).length > 1 ? { partial: true } : {}),
    ...(model ? { model } : {}),
  };
}

const mostFirst = <T extends UsageAmount>(rows: T[]) =>
  rows
    .filter((row) => row.tokens > 0 || row.cost !== null)
    .sort((a, b) => b.tokens - a.tokens || (b.cost ?? 0) - (a.cost ?? 0));

/** Reads what `projects.tree` answers. Null when it holds no list of projects. */
export function parseChatUsage(raw: unknown): ChatUsage | null {
  const { projects: nodes } = fields(raw);
  if (!Array.isArray(nodes)) return null;
  const chats = new Map<string, ChatUsageRow>();
  const projects: ProjectUsageRow[] = [];
  for (const entry of nodes) {
    const node = fields(entry);
    const own: ChatUsageRow[] = [];
    for (const session of list(node.previewSessions)) {
      const chat = parseChat(session);
      if (!chat || chats.has(chat.id)) continue;
      chats.set(chat.id, chat);
      own.push(chat);
    }
    if (!own.length) continue;
    projects.push({
      id: text(node.id) || `project-${projects.length}`,
      name: node.isNoProject === true ? "No project" : text(node.label) || "Unnamed project",
      chats: own.length,
      ...add(own),
    });
  }
  const all = [...chats.values()];
  return {
    chats: mostFirst(all),
    projects: mostFirst(projects),
    total: add(all),
    counted: all.length,
  };
}

function shortNumber(value: number): string {
  if (value < 1000) return String(Math.round(value));
  const [size, unit] = value < 999_950 ? [1000, "K"] : [1_000_000, "M"];
  return `${(value / size).toFixed(1).replace(/\.0$/, "")}${unit}`;
}

/** For example "1.2M tokens · about $3.40". */
export function describeUsage(
  { tokens, cost, estimated, partial }: UsageAmount,
  between = " · ",
): string {
  const least = partial ? "at least " : "";
  const parts = [`${least}${shortNumber(tokens)} ${tokens === 1 ? "token" : "tokens"}`];
  if (cost !== null && cost >= 0.005)
    parts.push(`${least || (estimated ? "about " : "")}$${cost.toFixed(2)}`);
  else if (cost !== null && !partial) parts.push("less than $0.01");
  return parts.join(between);
}
