import { describeError } from "../components/describeError";

/** A change of the model that Hermes put off during a turn, and now asks about or has refused. */
export interface ModelNotice {
  /** The change to send again, with the answer that Hermes expects. Absent when it refused the change. */
  ask?: { model: string } & Record<string, unknown>;
  text: string;
  /** What Hermes says about it. */
  detail: string;
  /** The model that the chat still uses, when Hermes names it. */
  current: string;
  /** What became of a change of the reasoning level, next to the news about the model. */
  level?: string;
  dismissed?: boolean;
}

const line = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** An event can come once more after the chat is opened again. What was dismissed stays so. */
const again = (before: ModelNotice | undefined, notice: ModelNotice) =>
  before?.dismissed && before.text === notice.text && before.detail === notice.detail
    ? before
    : notice;
const LEVEL = "The reasoning level was not changed.";
const levelNews = (notice?: ModelNotice) =>
  notice && !notice.dismissed
    ? (notice.level ?? (notice.text === LEVEL ? `${LEVEL} ${notice.detail}` : undefined))
    : undefined;

/** The notice of a chat after a `session.updated` event. */
export function modelNotice(
  before: ModelNotice | undefined,
  update: Record<string, any>,
): ModelNotice | undefined {
  const { operation, status, confirm, payload, reason } = update;
  if (operation !== "model" && operation !== "reasoning") return before;
  const level = levelNews(before);
  if (status === "confirmation_required" && line(confirm) && line(payload?.model)) {
    // Hermes asks again when a device opens the chat.
    if (before?.ask?.confirm === confirm) return before;
    return {
      ...(level && { level }),
      ask: { ...payload, confirm },
      text: `Change the model to ${line(update.target_model) || payload.model}?`,
      detail: line(update.confirm_message) || "Hermes wants you to confirm this change first.",
      current: line(update.committed_model),
    };
  }
  if (status === "refused") {
    const detail = describeError(
      Object.assign(new Error(line(reason) || "refused"), { data: update }),
    );
    if (operation === "reasoning") {
      if (before && !before.dismissed && before.text !== LEVEL)
        return { ...before, level: `${LEVEL} ${detail}` };
      return again(before, { text: LEVEL, detail, current: "" });
    }
    return again(before, {
      ...(level && { level }),
      text: `The model was not changed to ${line(update.target_model) || "the one you chose"}.`,
      detail,
      current: line(update.model),
    });
  }
  // Another choice took the place of the one that waited.
  return operation === "model" ? undefined : before;
}
