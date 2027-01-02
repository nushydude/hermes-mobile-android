/**
 * The second tap of a double tap can land on another button: a confirmation that replaced the first
 * one, or the next item, which moves up when this one goes away.
 */
export const DOUBLE_TAP_MS = 600;

export function createTapGuard(now: () => number = () => performance.now()) {
  let last = -Infinity;
  return {
    /** Whether a tap follows a counted one too closely. Pass false to check a tap without counting it. */
    isSecondTap: (count = true) => {
      const time = now();
      if (time - last < DOUBLE_TAP_MS) return true;
      if (count) last = time;
      return false;
    },
    /** Ignore taps from now on, because the buttons just moved by themselves. */
    holdTaps: () => {
      last = now();
    },
  };
}

/** Shared by the whole app, because the two taps can reach different components. */
export const { isSecondTap, holdTaps } = createTapGuard();

/** For a button that something else replaces when it is pressed. */
export const singleTap = (action: () => void) => () => {
  if (!isSecondTap()) action();
};

/** For a button that can appear under the finger after a `singleTap` button was pressed. */
export const settledTap = (action: () => void) => () => {
  if (!isSecondTap(false)) action();
};
