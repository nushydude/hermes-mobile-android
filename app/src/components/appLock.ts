/** What the phone does for the lock. */
export interface LockDevice {
  /** Whether the phone has a PIN, pattern or password. */
  isSecure(): boolean;
  /** Milliseconds since the phone started, also while it sleeps. */
  uptime(): number;
  /** Shows Android's own screen for it. True once the owner passed. */
  ask(title: string): Promise<boolean>;
  hideInRecents(hide: boolean): Promise<void>;
  /** Android's dialogs are above the app, so its cover does not reach them. */
  coverDialogs(cover: boolean): Promise<void>;
}

/** Covered: the owner left, and it is not known yet for how long. */
export type LockView = "open" | "covered" | "locked";

/** A look at another app, a photo picker or a permission question does not lock the app. */
export const GRACE_MS = 60_000;

/** The optional lock of the whole app. `wanted` is also true while the choice cannot be read. */
export function createAppLock(
  device: LockDevice | null,
  choice: { wanted: () => boolean; save: (on: boolean) => void },
) {
  const wanted = () => !!device && choice.wanted();
  let view: LockView = wanted() ? "locked" : "open";
  let leftAt = 0;
  let asking: object | null = null;
  /** Android's screen sends the app to the background, and back. */
  let leftToAnswer = false;
  const listeners = new Set<() => void>();
  const coverDialogs = () => void device?.coverDialogs(view !== "open").catch(() => {});
  const show = (next: LockView) => {
    if (view === next) return;
    view = next;
    coverDialogs();
    listeners.forEach((listener) => listener());
  };
  const hide = (on: boolean) => void device?.hideInRecents(on).catch(() => {});
  const ask = async (title: string) => {
    // Without a screen lock Android cannot tell the owner from anyone else.
    if (!device?.isSecure()) return true;
    const mine = (asking = {});
    try {
      return await device.ask(title);
    } finally {
      if (asking === mine) asking = null;
    }
  };
  const unlock = async () => {
    if (!wanted() || (await ask("Unlock Hermes"))) show("open");
  };
  const tryToUnlock = () => {
    if (view === "locked" && !asking) void unlock().catch(() => {});
  };
  const returned = () => {
    const answered = leftToAnswer;
    leftToAnswer = false;
    if (view === "covered") show(device!.uptime() - leftAt < GRACE_MS ? "open" : "locked");
    // After "Cancel" the owner decides when to try again.
    if (!answered) tryToUnlock();
  };
  return {
    available: !!device,
    getView: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Once the screens are there. Android can make them anew later, while the app stays covered. */
    start: (active: boolean) => {
      if (wanted()) hide(true);
      coverDialogs();
      if (active) returned();
    },
    left: () => {
      leftToAnswer = !!asking;
      if (view !== "open" || !wanted()) return;
      leftAt = device!.uptime();
      show("covered");
    },
    returned,
    /** Rejects when Android cannot ask. */
    unlock,
    /** Turning it on or off also needs the screen lock. False when the owner did not pass. */
    setWanted: async (on: boolean): Promise<boolean> => {
      if (on && !device?.isSecure())
        throw new Error("Set a screen lock in Android's settings first.");
      if (!(await ask(on ? "Turn on the app lock" : "Turn off the app lock"))) return false;
      choice.save(on);
      hide(on);
      show("open");
      return true;
    },
  };
}
