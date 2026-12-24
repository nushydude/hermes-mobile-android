/**
 * The second tap of a double tap can land on another button: a confirmation that replaced the first
 * one, or the next item, which moves up when this one goes away.
 */
export const DOUBLE_TAP_MS = 600;

/** Returns a check that is true for a tap that follows a counted tap too closely. */
export function createTapGuard(now: () => number = () => performance.now()) {
  let last = -Infinity;
  return () => {
    const time = now();
    if (time - last < DOUBLE_TAP_MS) return true;
    last = time;
    return false;
  };
}

/** Shared by the whole app, because the two taps can reach different components. */
export const isSecondTap = createTapGuard();
