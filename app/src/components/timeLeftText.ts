const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface TimeLeftText {
  text: string;
  /** Under two minutes, or over. */
  soon: boolean;
  /** Milliseconds until the text changes. Null when it does not change again. */
  changesIn: number | null;
}

/** The time left to answer a request, rounded down so that it never promises too much. */
export function timeLeft(expiresAt: number, now: number): TimeLeftText {
  const left = expiresAt - now;
  // The clock of the PC decides, so the phone does not say that it is over.
  if (left <= 0) return { text: "Time may be up", soon: true, changesIn: null };
  if (left < MINUTE) return { text: "Less than a minute left", soon: true, changesIn: left };
  const [unit, name] =
    left < HOUR ? [MINUTE, "minute"] : left < 2 * DAY ? [HOUR, "hour"] : [DAY, "day"];
  const count = Math.floor(left / unit);
  return {
    text: `${count} ${name}${count === 1 ? "" : "s"} left`,
    soon: left < 2 * MINUTE,
    changesIn: (left % unit) + 1,
  };
}
