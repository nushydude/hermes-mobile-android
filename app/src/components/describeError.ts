const LONGEST = 300;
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
  return reason.length > LONGEST ? `${reason.slice(0, LONGEST)}…` : reason;
}
