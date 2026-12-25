export type DeepLinkRoute =
  { kind: "session"; sessionId: string } | { kind: "inbox" } | { kind: "ops" };

export function routeFromUrl(input: string): DeepLinkRoute | null {
  try {
    const url = new URL(input);
    if (
      url.protocol !== "hermesmobile:" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    )
      return null;
    if (url.hostname === "session") {
      if (!/^\/[^/]+$/.test(url.pathname)) return null;
      const id = decodeURIComponent(url.pathname.slice(1));
      return id && id.length <= 512 && !/[\u0000-\u001f\u007f]/.test(id)
        ? { kind: "session", sessionId: id }
        : null;
    }
    if (
      (url.hostname === "inbox" || url.hostname === "ops") &&
      (url.pathname === "" || url.pathname === "/")
    ) {
      return { kind: url.hostname };
    }
    return null;
  } catch {
    return null;
  }
}

export function sessionFromUrl(input: string): string | null {
  try {
    const url = new URL(input);
    if (
      url.protocol !== "hermesmobile:" ||
      url.hostname !== "session" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      !/^\/[^/]+$/.test(url.pathname)
    )
      return null;
    const id = decodeURIComponent(url.pathname.slice(1));
    return id && id.length <= 512 && !/[\u0000-\u001f\u007f]/.test(id) ? id : null;
  } catch {
    return null;
  }
}
export function sessionUrl(id: string) {
  return `hermesmobile://session/${encodeURIComponent(id)}`;
}
export function eventKey(origin: string, event: any): string | null {
  if (!origin || !event.session_id || !event.replay_epoch || !Number.isSafeInteger(event.seq))
    return null;
  return JSON.stringify([origin, event.session_id, event.replay_epoch, event.seq]);
}
export function taskTerminalKey(origin: string, event: any): string | null {
  const id = event?.payload?.subagent_id,
    status = event?.payload?.status;
  if (
    !origin ||
    event?.type !== "subagent.complete" ||
    typeof event.session_id !== "string" ||
    !event.session_id ||
    typeof id !== "string" ||
    !id ||
    id.length > 512 ||
    !["completed", "failed", "error", "timeout", "interrupted"].includes(status)
  )
    return null;
  return JSON.stringify(["task", origin, event.session_id, id]);
}
export function offersDeny(choices: unknown): boolean {
  return (
    Array.isArray(choices) &&
    choices.some(
      (c) =>
        (typeof c === "string"
          ? c
          : c && typeof c === "object"
            ? (c.value ?? c.id ?? c.label)
            : null) === "deny",
    )
  );
}
/** Whether the request of an alert was answered or ended, going by the present state of its chat. */
export function isSettled(data: any, snapshot: any) {
  if (data?.session !== snapshot?.session_id || !Array.isArray(snapshot?.prompts)) return false;
  // A later turn can use a request ID again.
  return (
    (Number.isSafeInteger(snapshot.execution_generation) &&
      String(snapshot.execution_generation) !== data.generation) ||
    !snapshot.prompts.some((p: any) => p?.prompt_id === data.prompt)
  );
}
/** Alerts hide the command, so they can only deny. Approving needs the open chat (ADR 0005). */
export function canDenyFromAlert(data: any, origin: string, snapshot: any) {
  if (
    !data ||
    !origin ||
    data.origin !== origin ||
    data.session !== snapshot?.session_id ||
    String(snapshot.execution_generation) !== data.generation
  )
    return false;
  return (
    Array.isArray(snapshot.prompts) &&
    snapshot.prompts.some(
      (p: any) =>
        p &&
        p.prompt_id === data.prompt &&
        (p.execution_generation == null || String(p.execution_generation) === data.generation) &&
        offersDeny(p.choices) &&
        !p.question &&
        !String(p.kind ?? p.type ?? "").includes("clarify"),
    )
  );
}
