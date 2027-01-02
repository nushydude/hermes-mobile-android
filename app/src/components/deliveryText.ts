import type { ChatState, Delivery, DeliveryStep, QueuedEdit } from "../types";
import { mayHaveArrived } from "../state/deliveries";

const STEPS: Record<DeliveryStep, string> = {
  saved: "Saved on this phone",
  sent: "Sent to Hermes",
  unanswered: "No answer from Hermes",
  confirmed: "Confirmed by Hermes",
  refused: "Refused by Hermes",
  held: "Kept on this phone",
  steered: "Taken into the running answer",
  resent: "Sent as a message instead",
  discarded: "Discarded",
  withdrawn: "Taken out of the queue",
  lost: "Hermes lost track of it",
  finished: "Finished",
};
/** What happened, in order. */
export const timeline = ({ steps }: Delivery) =>
  steps.map(({ step, at, detail }, n) => {
    const text =
      step === "sent" && steps.slice(0, n).some((earlier) => earlier.step === "sent")
        ? "Sent again, as the same message"
        : STEPS[step];
    return { at, text: detail ? `${text}. ${detail}` : text };
  });

const KINDS = { message: "Message", edit: "Edit of a queued message", steer: "Steer" };
export const kindText = (delivery: Delivery) => KINDS[delivery.kind];

export type DeliverySummary = {
  label: string;
  /** What the owner can do, or why there is nothing to do. */
  next: string;
  warning: boolean;
  /** The app can send it again without a second run. */
  retry?: boolean;
  /** Hermes can say more. */
  check?: boolean;
};
export type DeliverySource = {
  connected: boolean;
  /** What still waits on the phone, by submission. */
  waiting: Array<{ submission_id: string; error?: string; reason?: string }>;
  /** The queue as Hermes reports it. */
  pending: ChatState["pending"];
};

const lostTrack = (pending: ChatState["pending"], admission: string | undefined) =>
  !!admission &&
  pending.some((value) => {
    const row = value as { admission_id?: unknown; status?: unknown } | null;
    return row?.admission_id === admission && row.status === "unknown";
  });
/** An edit of a message that has left the queue cannot succeed any more. */
const pointless = (reason: string | undefined) =>
  reason === "admission_started" || reason === "not_found";

/** Where a message is now, and what is safe to do. */
export function deliverySummary(
  delivery: Delivery,
  { connected, waiting, pending }: DeliverySource,
): DeliverySummary {
  const last = delivery.steps.at(-1)!;
  const unsure = mayHaveArrived(delivery);
  const item = waiting.find((row) => row.submission_id === delivery.id);
  if (item?.error)
    return unsure
      ? {
          label: "Delivery unknown",
          next: "It may have arrived. Retry is safe, and writing it again is not: Hermes knows this message by its ID and does not run it twice.",
          warning: true,
          retry: true,
        }
      : {
          label: "Not sent",
          next: pointless(item.reason)
            ? `${item.error} You can send your edit as a new message, above the message field.`
            : `${item.error} It did not run.`,
          warning: true,
          retry: !pointless(item.reason),
        };
  if (item)
    return unsure
      ? {
          label: connected ? "Sent, waiting for the answer" : "Delivery unknown",
          next: "It may have arrived. The app asks Hermes again by itself, with the same ID, so it does not run twice.",
          warning: !connected,
        }
      : {
          label: "Waiting to be sent",
          next: connected
            ? "It goes out after the messages before it."
            : "It goes out by itself when Hermes can be reached. It did not run yet.",
          warning: false,
        };
  if (last.step === "discarded" || last.step === "withdrawn")
    return {
      label: STEPS[last.step],
      next: unsure
        ? "It may have arrived before that. Look at the chat before you write it again."
        : (last.detail ?? "It does not run."),
      warning: unsure,
    };
  if (delivery.kind === "steer" && unsure)
    return {
      label: "Delivery unknown",
      next: "Hermes may have it. The app does not repeat a steer, because Hermes could follow it twice. Read the running answer before you send it again.",
      warning: true,
    };
  if (last.step === "refused")
    return {
      label: "Refused by Hermes",
      next:
        delivery.kind === "steer"
          ? "It changed nothing. Your text is still in the message field."
          : "It did not run.",
      warning: true,
    };
  if (last.step === "resent")
    return {
      label: STEPS.resent,
      next: "The running answer could not take it. The message next to this one has it.",
      warning: false,
    };
  if (last.step === "lost" || lostTrack(pending, delivery.admission_id))
    return {
      label: "Hermes lost track of it",
      next: "It may have run in part. Look at the chat and at your files before you write it again. The app does not repeat it.",
      warning: true,
      check: !!delivery.admission_id,
    };
  if (unsure)
    // Its place in the outbox is gone, for example after a repair of the storage.
    return {
      label: "Delivery unknown",
      next: "It may have arrived. Look at the chat before you write it again.",
      warning: true,
    };
  if (last.step === "finished")
    return { label: STEPS.finished, next: last.detail ?? "", warning: false };
  return {
    label: STEPS[last.step],
    next: last.detail ?? "Hermes has it. There is nothing to do.",
    warning: false,
    check: !!delivery.admission_id,
  };
}

/** What still waits on the phone, in the form that `deliverySummary` needs. */
export const waitingIn = (
  outbox: Array<{ session_id: string; submission_id: string; error?: string }>,
  edits: QueuedEdit[],
  sessionId: string,
): DeliverySource["waiting"] => [...outbox, ...edits].filter((row) => row.session_id === sessionId);
