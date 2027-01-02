const obj = (value: unknown): Record<string, any> =>
  value && typeof value === "object" ? (value as Record<string, any>) : {};
const seconds = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value * 1000 : undefined;

/** Two reports of one deadline differ by the time each took to arrive. */
const SAME_DEADLINE_MS = 30_000;

/** When a request stops waiting for an answer, on this phone's clock. */
function deadline(
  prompt: Record<string, any>,
  known: number | undefined,
  now: number,
): number | undefined {
  // A snapshot says how much time is left, so the two clocks need not agree.
  const left = seconds(prompt.remaining_s);
  if (left !== undefined) {
    const at = now + left;
    return known !== undefined && known <= at && at - known < SAME_DEADLINE_MS ? known : at;
  }
  // An event gives the whole time, and it can be a replay or a request that was restored. Then the
  // PC's own deadline is sooner. One that is already over means that the clocks do not agree.
  const whole = seconds(prompt.timeout_s) || undefined;
  const onPc = seconds(prompt.deadline_at);
  const times = [
    known,
    whole === undefined ? undefined : now + whole,
    onPc !== undefined && onPc > now ? onPc : undefined,
  ].filter((time) => time !== undefined);
  return times.length ? Math.min(...times) : undefined;
}

/**
 * Add `expiresAt` to each request that has a time limit. `before` holds the requests that the chat
 * already had, so a request that arrives again keeps its time.
 */
export function withDeadlines(
  prompts: readonly unknown[],
  before: readonly unknown[],
  now = Date.now(),
): unknown[] {
  return prompts.map((value) => {
    const { expiresAt: _notFromTheGateway, ...prompt } = obj(value);
    if (prompt.prompt_id == null) return value;
    const same = before
      .map(obj)
      .find(
        (other) =>
          other.prompt_id === prompt.prompt_id &&
          other.execution_generation === prompt.execution_generation,
      );
    const expiresAt = deadline(prompt, same?.expiresAt, now);
    return expiresAt === undefined ? prompt : { ...prompt, expiresAt };
  });
}
