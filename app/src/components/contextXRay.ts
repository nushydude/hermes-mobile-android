import { colors } from "../theme";

export interface RawContextCategory {
  color?: string;
  id?: string;
  label?: string;
  tokens?: number;
}

export interface RawContextFileSource {
  label?: string;
  path?: string;
  chars?: number;
  est_tokens?: number;
  loaded?: boolean;
  status?: string;
}

export interface RawPromptCacheWindow {
  guaranteed_until?: number | null;
  estimated_until?: number | null;
  tier?: string | null;
  confidence?: string;
  reason?: string;
  refreshed_at?: number | null;
  coverage?: Record<string, number>;
  warming_off?: boolean;
  tier_pending?: boolean;
  learned?: string | null;
}

export interface RawSessionContextBreakdown {
  categories?: RawContextCategory[];
  context_max?: number;
  context_percent?: number;
  context_used?: number;
  estimated_total?: number;
  context_estimated?: boolean;
  context_source?: string;
  model?: string;
  context_files?: RawContextFileSource[];
  prompt_cache?: RawPromptCacheWindow | null;
}

export interface FormattedContextCategory {
  id: string;
  label: string;
  tokens: number;
  formattedTokens: string;
  percentOfUsed: number;
  percentOfMax: number;
  color: string;
}

export interface FormattedContextFile {
  label: string;
  path: string;
  chars: number;
  estTokens: number;
  formattedTokens: string;
  loaded: boolean;
  status: string;
}

export type PromptCacheState = "warm" | "maybe" | "pending" | "cold" | "unknown";

export interface FormattedPromptCache {
  state: PromptCacheState;
  label: string;
  detail: string | null;
}

export interface FormattedContextXRay {
  model: string;
  usedTokens: number;
  maxTokens: number;
  percent: number;
  tokenSummary: string;
  estimated: boolean;
  source: string;
  severity: "normal" | "warning" | "critical";
  categories: FormattedContextCategory[];
  contextFiles: FormattedContextFile[];
  totalContextFiles: number;
  promptCache: FormattedPromptCache;
}

export interface FormatContextXRayOptions {
  nowSeconds?: number;
  maxFiles?: number;
}

const WARM_FOREST_CATEGORY_PALETTE: readonly string[] = [
  colors.accent,
  colors.lavender,
  colors.peach,
  colors.warning,
  colors.userBubble,
  colors.danger,
  colors.muted,
];

const CATEGORY_COLOR_BY_ID: Readonly<Record<string, string>> = {
  system: colors.lavender,
  system_prompt: colors.lavender,
  tools: colors.peach,
  tool_definitions: colors.peach,
  tool_results: colors.warning,
  memory: colors.userBubble,
  skills: colors.userBubble,
  context_files: colors.accent,
  files: colors.accent,
  messages: colors.accent,
  conversation: colors.accent,
  history: colors.accent,
  user: colors.userBubble,
  assistant: colors.lavender,
  reasoning: colors.warning,
  other: colors.muted,
};

function finiteNonNegative(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value < 0 ? 0 : value;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(100, value));
  return Math.round(clamped * 10) / 10;
}

export function formatTokenCount(tokens: number): string {
  const safe = finiteNonNegative(tokens) ?? 0;
  if (safe < 1000) return String(Math.round(safe));
  if (safe < 1_000_000) {
    const k = safe / 1000;
    if (k >= 99.95) return `${Math.round(k)}k`;
    const rounded = Math.round(k * 10) / 10;
    return rounded % 1 === 0 ? `${rounded.toFixed(0)}k` : `${rounded.toFixed(1)}k`;
  }
  const m = safe / 1_000_000;
  const rounded = Math.round(m * 10) / 10;
  return rounded % 1 === 0 ? `${rounded.toFixed(0)}M` : `${rounded.toFixed(1)}M`;
}

function formatDurationSeconds(seconds: number): string {
  const safe = Math.max(1, Math.round(seconds));
  if (safe < 60) return `${safe}s`;
  const minutes = Math.floor(safe / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

function pickCategoryColor(id: string, index: number): string {
  const key = id.trim().toLowerCase();
  if (key && key in CATEGORY_COLOR_BY_ID) {
    return CATEGORY_COLOR_BY_ID[key];
  }
  return WARM_FOREST_CATEGORY_PALETTE[index % WARM_FOREST_CATEGORY_PALETTE.length];
}

function formatPromptCache(
  cache: RawPromptCacheWindow | null | undefined,
  nowSeconds: number,
): FormattedPromptCache {
  if (!cache) {
    return { state: "unknown", label: "Cache unknown", detail: null };
  }
  const reason =
    typeof cache.reason === "string" && cache.reason.trim() ? cache.reason.trim() : null;
  const tier = typeof cache.tier === "string" && cache.tier.trim() ? cache.tier.trim() : null;

  if (cache.warming_off) {
    return { state: "cold", label: "Cache off", detail: reason };
  }

  const guaranteed =
    typeof cache.guaranteed_until === "number" && Number.isFinite(cache.guaranteed_until)
      ? cache.guaranteed_until
      : null;
  const estimated =
    typeof cache.estimated_until === "number" && Number.isFinite(cache.estimated_until)
      ? cache.estimated_until
      : null;

  if (guaranteed !== null && guaranteed > nowSeconds) {
    const remaining = formatDurationSeconds(guaranteed - nowSeconds);
    return {
      state: "warm",
      label: "Cache warm",
      detail: tier ? `${remaining} left · ${tier}` : `${remaining} left`,
    };
  }

  if (estimated !== null && estimated > nowSeconds) {
    const remaining = formatDurationSeconds(estimated - nowSeconds);
    return {
      state: "maybe",
      label: "Cache warm",
      detail: tier ? `~${remaining} left · ${tier}` : `~${remaining} left`,
    };
  }

  if (cache.tier_pending) {
    return { state: "pending", label: "Cache warming", detail: reason };
  }

  if (guaranteed !== null || estimated !== null) {
    return { state: "cold", label: "Cache cold", detail: reason ?? "Prefix expired" };
  }

  return { state: "cold", label: "Cache cold", detail: reason };
}

export function formatContextXRay(
  raw: RawSessionContextBreakdown | null | undefined,
  options: FormatContextXRayOptions = {},
): FormattedContextXRay {
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxFiles = Math.max(1, options.maxFiles ?? 8);

  const rawCategories = Array.isArray(raw?.categories) ? raw.categories : [];
  const normalizedCategories = rawCategories
    .map((cat, idx) => {
      const tokens = finiteNonNegative(cat?.tokens) ?? 0;
      const id = typeof cat?.id === "string" && cat.id.trim() ? cat.id.trim() : `category-${idx}`;
      const label = typeof cat?.label === "string" && cat.label.trim() ? cat.label.trim() : id;
      return { id, label, tokens };
    })
    .filter((cat) => cat.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label));

  const categoryTotal = normalizedCategories.reduce((sum, cat) => sum + cat.tokens, 0);
  const usedTokens =
    finiteNonNegative(raw?.context_used) ??
    finiteNonNegative(raw?.estimated_total) ??
    categoryTotal;
  const maxTokens = finiteNonNegative(raw?.context_max) ?? 0;

  const rawPercent =
    typeof raw?.context_percent === "number" && Number.isFinite(raw.context_percent)
      ? raw.context_percent
      : null;
  const computedPercent =
    rawPercent !== null
      ? clampPercent(rawPercent)
      : maxTokens > 0
        ? clampPercent((usedTokens / maxTokens) * 100)
        : 0;

  const usedDenominator = usedTokens > 0 ? usedTokens : categoryTotal;
  const categories: FormattedContextCategory[] = normalizedCategories.map((cat, idx) => ({
    id: cat.id,
    label: cat.label,
    tokens: cat.tokens,
    formattedTokens: formatTokenCount(cat.tokens),
    percentOfUsed: usedDenominator > 0 ? clampPercent((cat.tokens / usedDenominator) * 100) : 0,
    percentOfMax: maxTokens > 0 ? clampPercent((cat.tokens / maxTokens) * 100) : 0,
    color: pickCategoryColor(cat.id, idx),
  }));

  const rawFiles = Array.isArray(raw?.context_files) ? raw.context_files : [];
  const sortedFiles: FormattedContextFile[] = rawFiles
    .map((file) => {
      const path = typeof file?.path === "string" ? file.path.trim() : "";
      const label =
        typeof file?.label === "string" && file.label.trim()
          ? file.label.trim()
          : path || "Context file";
      const estTokens = finiteNonNegative(file?.est_tokens) ?? 0;
      const chars = finiteNonNegative(file?.chars) ?? 0;
      const loaded = Boolean(file?.loaded);
      const status = typeof file?.status === "string" ? file.status.trim() : "";
      return {
        label,
        path: path || label,
        chars,
        estTokens,
        formattedTokens: formatTokenCount(estTokens),
        loaded,
        status,
      };
    })
    .sort((a, b) => b.estTokens - a.estTokens || b.chars - a.chars || a.path.localeCompare(b.path));

  const severity: FormattedContextXRay["severity"] =
    computedPercent >= 90 ? "critical" : computedPercent >= 70 ? "warning" : "normal";

  const tokenSummary =
    maxTokens > 0
      ? `${formatTokenCount(usedTokens)} / ${formatTokenCount(maxTokens)}`
      : `${formatTokenCount(usedTokens)} tokens`;

  return {
    model: typeof raw?.model === "string" ? raw.model.trim() : "",
    usedTokens,
    maxTokens,
    percent: computedPercent,
    tokenSummary,
    estimated: Boolean(raw?.context_estimated),
    source: typeof raw?.context_source === "string" ? raw.context_source.trim() : "",
    severity,
    categories,
    contextFiles: sortedFiles.slice(0, maxFiles),
    totalContextFiles: sortedFiles.length,
    promptCache: formatPromptCache(raw?.prompt_cache, nowSeconds),
  };
}
