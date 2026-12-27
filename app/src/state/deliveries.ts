import type { ChatState, Delivery, DeliveryStep } from "../types";

const MOST = 20;
const MOST_STEPS = 12;
const LONGEST_TEXT = 200;

export const STOPPED = "The answer stopped before its end.";
export const FAILED = "Hermes reported an error.";
const UNREAD = "The answer stopped, and Hermes may not have read this message.";

type New = Pick<Delivery, "id" | "kind"> & { text: string; images?: number };

/** The chat with a record of a message that this phone is about to send. */
export function startDelivery(
  chat: ChatState,
  { id, kind, text, images }: New,
  step: DeliveryStep,
  at = Date.now(),
): ChatState {
  const entry: Delivery = {
    id,
    kind,
    text: text.trim().slice(0, LONGEST_TEXT),
    ...(images ? { images } : {}),
    steps: [{ step, at }],
  };
  return { ...chat, deliveries: [...(chat.deliveries ?? []), entry].slice(-MOST) };
}

/** The chat after something happened to a message. `id` is its submission or its admission. */
export function noteDelivery(
  chat: ChatState,
  id: string,
  step: DeliveryStep,
  more: { detail?: string; admission_id?: unknown } = {},
  at = Date.now(),
): ChatState {
  const { admission_id } = more;
  if (!chat.deliveries?.some((entry) => entry.id === id || entry.admission_id === id)) return chat;
  return {
    ...chat,
    deliveries: chat.deliveries.map((entry) => {
      if (entry.id !== id && entry.admission_id !== id) return entry;
      const last = entry.steps.at(-1)!;
      // It was on its way into an answer, and that stopped.
      const unread = step === "withdrawn" && last.step === "steered";
      const { step: now, detail } = unread
        ? { step: "finished" as const, detail: UNREAD }
        : { step, detail: more.detail };
      // An event and an answer can both tell of one thing, and asking again tells it once more.
      const again =
        now !== "sent" &&
        last.step === now &&
        (last.detail === detail || (now !== "confirmed" && (!detail || !last.detail)));
      const said = detail ?? (again ? last.detail : undefined);
      const steps = [
        ...(again ? entry.steps.slice(0, -1) : entry.steps),
        { step: now, at, ...(said ? { detail: said } : {}) },
      ];
      return {
        ...entry,
        ...(typeof admission_id === "string" && admission_id ? { admission_id } : {}),
        // How it began and how it ended matter most.
        steps: steps.length > MOST_STEPS ? [steps[0], ...steps.slice(1 - MOST_STEPS)] : steps,
      };
    }),
  };
}

/** Whether a copy left the phone and Hermes has not said what became of it. */
export function mayHaveArrived({ steps }: Delivery): boolean {
  let open = 0;
  for (const { step } of steps)
    if (step === "sent") open++;
    else if (step === "unanswered") open = Math.max(1, open);
    // This is about one copy. An earlier one can have arrived before Hermes restarted.
    else if (step === "refused") open = Math.max(0, open - 1);
    else if (["confirmed", "steered", "resent", "finished"].includes(step)) open = 0;
  return open > 0;
}

export const withoutDelivery = (chat: ChatState, id: string): ChatState => ({
  ...chat,
  deliveries: chat.deliveries?.filter((entry) => entry.id !== id),
});

/** One list for two IDs that turned out to be one chat. */
export const joinDeliveries = (a: Delivery[] = [], b: Delivery[] = []): Delivery[] =>
  [...new Map([...a, ...b].map((entry) => [entry.id, entry])).values()]
    .sort((x, y) => x.steps[0].at - y.steps[0].at)
    .slice(-MOST);

/** What a receipt of Hermes says about a message. */
export function receiptStep(receipt: {
  status?: unknown;
  outcome?: unknown;
  steer_evidence?: unknown;
}): { step: DeliveryStep; detail?: string } {
  const { status, outcome, steer_evidence } = receipt;
  if (status === "queued") return { step: "confirmed", detail: "It waits in the queue." };
  if (status === "started") return { step: "confirmed", detail: "Hermes works on it." };
  if (status === "unknown") return { step: "lost" };
  if (status !== "terminal") throw new Error("Hermes gave no receipt for this message.");
  if (outcome === "steered") return { step: "steered" };
  if (outcome === "cancelled") return { step: "withdrawn" };
  if (outcome === "interrupted")
    return {
      step: "finished",
      detail:
        steer_evidence === "needs_confirmation" || steer_evidence === "unknown" ? UNREAD : STOPPED,
    };
  return { step: "finished", ...(outcome === "failed" ? { detail: FAILED } : {}) };
}

/**
 * What became of a message that never got an answer of its own. Hermes ends it with the same event
 * as an answer, but without the status of one. Undefined for the end of an answer.
 */
export function endWithoutAnswer(event: {
  type?: unknown;
  payload?: unknown;
}): DeliveryStep | undefined {
  if (event.type !== "message.complete") return;
  const { status, outcome } = Object(event.payload);
  if (status) return;
  return outcome === "steered" ? "steered" : outcome === "cancelled" ? "withdrawn" : undefined;
}
