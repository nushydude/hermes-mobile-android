import { describe, expect, it, vi } from "vitest";
import { createAppLock, GRACE_MS } from "./appLock";

function setup({ on = true, secure = true, device = true } = {}) {
  let time = 1_000;
  const answers: Array<(passed: boolean) => void> = [];
  const phone = {
    secure,
    isSecure: () => phone.secure,
    uptime: () => time,
    ask: vi.fn((_title: string) => new Promise<boolean>((resolve) => answers.push(resolve))),
    hideInRecents: vi.fn(async (_hide: boolean) => {}),
    coverDialogs: vi.fn(async (_cover: boolean) => {}),
  };
  const choice = { on };
  const save = vi.fn((next: boolean) => {
    choice.on = next;
  });
  const lock = createAppLock(device ? phone : null, { wanted: () => choice.on, save });
  return {
    lock,
    phone,
    choice,
    save,
    wait: (ms: number) => (time += ms),
    /** Android's screen comes up, and goes away again with this answer. */
    answer: async (passed: boolean, order: "first" | "last" = "first") => {
      lock.left();
      if (order === "last") lock.returned();
      answers.pop()!(passed);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      if (order === "first") lock.returned();
      await Promise.resolve();
    },
  };
}

describe("the app lock", () => {
  it.each(["first", "last"] as const)(
    "asks at the start, also when its answer comes %s",
    async (order) => {
      const { lock, phone, answer } = setup();
      expect(lock.getView()).toBe("locked");
      lock.start(true);
      lock.returned(); // Android can report the start as a return
      expect(phone.ask).toHaveBeenCalledTimes(1);
      expect(phone.hideInRecents).toHaveBeenCalledWith(true);
      await answer(true, order);
      expect(lock.getView()).toBe("open");
      expect(phone.ask).toHaveBeenCalledTimes(1);
    },
  );

  it("waits for the owner after Cancel, and asks again when they come back later", async () => {
    const { lock, phone, answer } = setup();
    lock.start(true);
    await answer(false);
    expect(lock.getView()).toBe("locked");
    expect(phone.ask).toHaveBeenCalledTimes(1);
    lock.left();
    lock.returned();
    expect(phone.ask).toHaveBeenCalledTimes(2);
    await answer(true);
    expect(lock.getView()).toBe("open");
  });

  it("is covered from when the owner leaves, and locked only after a minute away", async () => {
    const { lock, phone, wait, answer } = setup();
    lock.start(true);
    expect(phone.coverDialogs).toHaveBeenLastCalledWith(true);
    await answer(true);
    expect(phone.coverDialogs).toHaveBeenLastCalledWith(false);
    lock.left();
    expect(lock.getView()).toBe("covered");
    expect(phone.coverDialogs).toHaveBeenLastCalledWith(true);
    wait(GRACE_MS - 1);
    lock.returned();
    expect(lock.getView()).toBe("open");
    lock.left();
    wait(GRACE_MS);
    lock.returned();
    expect(lock.getView()).toBe("locked");
    expect(phone.ask).toHaveBeenCalledTimes(2);
  });

  it("opens or locks also when Android makes the screens anew instead of returning", async () => {
    const { lock, phone, wait, answer } = setup();
    lock.start(true);
    await answer(true);
    lock.left();
    lock.start(true);
    expect(lock.getView()).toBe("open");
    lock.left();
    wait(GRACE_MS);
    lock.start(true);
    expect(lock.getView()).toBe("locked");
    expect(phone.ask).toHaveBeenCalledTimes(2);
  });

  it("does not ask in the background", () => {
    const { lock, phone } = setup();
    lock.start(false);
    expect(phone.ask).not.toHaveBeenCalled();
    expect(lock.getView()).toBe("locked");
  });

  it("needs the screen lock to be turned on or off", async () => {
    const { lock, phone, choice, save, answer } = setup({ on: false });
    lock.start(true);
    lock.left();
    expect(lock.getView()).toBe("open");
    lock.returned();
    expect(phone.ask).not.toHaveBeenCalled();

    let done = lock.setWanted(true);
    await answer(false);
    expect(await done).toBe(false);
    expect(save).not.toHaveBeenCalled();
    done = lock.setWanted(true);
    await answer(true);
    expect(await done).toBe(true);
    expect(choice.on).toBe(true);
    expect(phone.hideInRecents).toHaveBeenLastCalledWith(true);
    expect(lock.getView()).toBe("open");

    done = lock.setWanted(false);
    await answer(false);
    expect(await done).toBe(false);
    expect(choice.on).toBe(true);
    expect(lock.getView()).toBe("open");
    done = lock.setWanted(false);
    await answer(true);
    expect(await done).toBe(true);
    expect(phone.hideInRecents).toHaveBeenLastCalledWith(false);
    expect(lock.getView()).toBe("open");
  });

  it("locks when someone leaves the question about turning it off for a long time", async () => {
    const { lock, wait, answer } = setup();
    lock.start(true);
    await answer(true);
    void lock.setWanted(false);
    lock.left();
    wait(GRACE_MS);
    lock.returned();
    expect(lock.getView()).toBe("locked");
  });

  it("does not shut out an owner whose phone has no screen lock any more", async () => {
    const { lock, phone } = setup({ secure: false });
    await lock.unlock();
    expect(lock.getView()).toBe("open");
    expect(phone.ask).not.toHaveBeenCalled();
    const off = setup({ on: false, secure: false });
    await expect(off.lock.setWanted(true)).rejects.toThrow("Set a screen lock");
    expect(off.save).not.toHaveBeenCalled();
  });

  it("opens without a question once the choice turns out to be off", async () => {
    const { lock, choice, phone } = setup();
    choice.on = false; // storage can be read again
    lock.start(true);
    await Promise.resolve();
    expect(lock.getView()).toBe("open");
    expect(phone.ask).not.toHaveBeenCalled();
  });

  it("stays locked and can ask again when Android fails to ask", async () => {
    const { lock, phone, answer } = setup();
    phone.ask.mockRejectedValueOnce(new Error("activity_unavailable"));
    await expect(lock.unlock()).rejects.toThrow("activity_unavailable");
    expect(lock.getView()).toBe("locked");
    const done = lock.unlock();
    await answer(true);
    await done;
    expect(lock.getView()).toBe("open");
  });

  it("does nothing in a build without it", () => {
    const { lock } = setup({ device: false });
    expect(lock.available).toBe(false);
    lock.start(true);
    lock.left();
    lock.returned();
    expect(lock.getView()).toBe("open");
  });
});
