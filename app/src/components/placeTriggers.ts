export type PlaceTriggerTransition = "enter" | "exit";

export type PlaceTriggerInput = {
  enabled: boolean;
  transition: PlaceTriggerTransition;
  placeName: string;
  runningCount: number;
  attentionCount: number;
};

export type PlaceTriggerNotification = {
  title: string;
  body: string;
};

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;
const MAX_PLACE_NAME_LENGTH = 40;
const HOME_PLACE_PATTERN = /\bhome\b/i;
const WORK_PLACE_PATTERN = /\b(work|office)\b/i;

function normalizeCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function sanitizePlaceName(raw: string): string {
  const cleaned = raw.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length <= MAX_PLACE_NAME_LENGTH) return cleaned;
  return cleaned.slice(0, MAX_PLACE_NAME_LENGTH).trimEnd();
}

/**
 * Pure on-device evaluator for gentle arrival/departure Hermes briefings.
 * Uses only aggregate counts and sanitized place names; never inspects message
 * content or performs network calls.
 */
export function evaluatePlaceTrigger(input: PlaceTriggerInput): PlaceTriggerNotification | null {
  if (!input.enabled) return null;

  const runningCount = normalizeCount(input.runningCount);
  const attentionCount = normalizeCount(input.attentionCount);
  const totalActive = runningCount + attentionCount;
  if (totalActive === 0) return null;

  const placeName = sanitizePlaceName(input.placeName);
  if (!placeName) return null;

  if (input.transition === "enter" && HOME_PLACE_PATTERN.test(placeName)) {
    const parts: string[] = [];
    if (attentionCount > 0) parts.push(`${attentionCount} waiting for approval`);
    if (runningCount > 0) parts.push(`${runningCount} running`);
    return {
      title: "Welcome home · Hermes update",
      body: `${parts.join(" · ")} — tap to review.`,
    };
  }

  if (input.transition === "exit" && WORK_PLACE_PATTERN.test(placeName)) {
    const itemLabel = totalActive === 1 ? "active item" : "active items";
    return {
      title: `Leaving ${placeName} · Hermes briefing`,
      body: `${totalActive} ${itemLabel} ready for your commute review.`,
    };
  }

  return null;
}
