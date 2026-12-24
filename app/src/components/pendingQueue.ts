/** Canonical pending includes the active admission as well as FIFO waiters. */
export function waitingPrompts<T>(pending: T[]): T[] {
  return pending.filter(
    (value) =>
      !!value && typeof value === "object" && (value as { status?: unknown }).status === "queued",
  );
}
/** Whether the gateway offers a control for a queued prompt. Older gateways do not list them. */
export function queueControl(value: unknown, control: "replace" | "steer"): boolean {
  const controls = (value as { controls?: unknown } | null)?.controls;
  return !Array.isArray(controls) || controls.includes(control);
}
export function unknownPrompts<T>(pending: T[]): T[] {
  return pending.filter(
    (value) =>
      !!value && typeof value === "object" && (value as { status?: unknown }).status === "unknown",
  );
}
