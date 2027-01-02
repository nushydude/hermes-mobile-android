const LONGEST = 300;

export const WORKING = "Hermes is still working in this chat. Try again when it has finished.";
const CHANGED = "This has just changed. Look at it again, then try once more.";
const RESTARTING = "Hermes is restarting. Try again in a moment.";
const NO_FOLDER = "The folder of this chat was moved or deleted on the PC.";
/** What Hermes means with the code of a refusal. */
const REFUSALS: Record<string, string> = {
  session_busy: WORKING,
  unknown_execution:
    "Hermes restarted while it worked in this chat, and does not know how that ended. In the chat, choose Discard unknown beside that message, then try again.",
  revision_conflict: CHANGED,
  stale_generation: CHANGED,
  stale_epoch: RESTARTING,
  runtime_draining: RESTARTING,
  runtime_retired: RESTARTING,
  storage_unavailable: "Hermes could not read or save its data. Try again in a moment.",
  permission_denied: "Hermes does not allow this from the phone.",
  not_found: "Hermes does not have this any more.",
  admission_conflict: "Hermes already has another version of this. Look at the chat first.",
  admission_started: "Hermes has already started this message.",
  queue_full: "Too many messages wait in this chat. Try again when Hermes has done some of them.",
  unsupported_command: "This command does not work from the phone.",
  command_unavailable: "This command is not available now.",
  unknown_skill: "Hermes does not have this skill.",
  session_read_only: "Hermes can show this chat but not continue it. Start a new chat.",
  cron_session_read_only: "This chat belongs to a scheduled job. Start a new chat.",
  workspace_unavailable: NO_FOLDER,
  cwd_unavailable: NO_FOLDER,
  launch_credentials_unavailable:
    "The API key that this chat started with was changed or removed. Start a new chat to use the current one.",
  provider_reauth_required: "Sign in to the provider of the model again on the PC.",
  profile_mismatch: "This belongs to another profile of Hermes.",
  export_too_large: "This chat is too long for one file.",
};
/** Hermes writes the detail of these for the owner. That of others is for its log. */
const DETAILED = /^(?:unsupported_command|command_unavailable|\w+_failed)$/;

function describeRefusal(error: unknown, message: string): string | undefined {
  const { reason, detail, cause, field } = Object((error as { data?: unknown } | null)?.data);
  // Some refusals say in words what is wrong, beside the code.
  if (!/^[a-z]+(?:_[a-z]+)+$/.test(message)) return;
  if (cause === "disk_full") return "The disk of the PC is full, so Hermes cannot save anything.";
  const code = typeof reason === "string" ? reason : message;
  if (code === "permission_denied" && field === "subscription")
    return "Hermes does not have this chat open for the phone. Close the app, open it and try again.";
  if (DETAILED.test(code) && typeof detail === "string" && detail.trim()) return detail.trim();
  if (Object.hasOwn(REFUSALS, code)) return REFUSALS[code];
  return `Hermes refused this (${[code, detail].filter(Boolean).join(": ")}).`;
}

const NO_ANSWER = /^request timed out|^gateway (?:connection )?(?:lost|closed)$/i;
/** Whether the request may have reached Hermes although no answer came. */
export const isUnanswered = (error: unknown): boolean =>
  error instanceof Error && NO_ANSWER.test(error.message);

/** What went wrong, in words for the owner. `fallback` is for an error that says nothing. */
export function describeError(error: unknown, fallback = "Please try again."): string {
  if ((error as { code?: unknown } | null | undefined)?.code === -32601)
    return "This version of Hermes does not support that.";
  const said = typeof error === "string" ? error : (error as { message?: unknown } | null)?.message;
  const message = typeof said === "string" ? said : "";
  // A native module wraps the reason in the name of the function that failed.
  const reason = message.split("Caused by:").at(-1)!.trim();
  if (/^request timed out/i.test(reason)) return "Hermes did not answer in time.";
  if (/^gateway (is |connection )?(not (connected|ready|available)|lost|closed)$/i.test(reason))
    return "There is no connection to Hermes.";
  if (!reason) return fallback;
  const text = describeRefusal(error, reason) ?? reason;
  return text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text;
}

export function describeBranchError(error: unknown): string {
  return isUnanswered(error)
    ? "Hermes did not answer, so the new chat may be there already. If you try again now, Hermes opens that one instead of making a second."
    : describeError(error);
}
