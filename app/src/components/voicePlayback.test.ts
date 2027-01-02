import { describe, expect, it, vi } from "vitest";
import { VoicePlayback, type PlaybackHandle, type PlaybackStatus } from "./voicePlayback";
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
function fake() {
  let listener: (s: PlaybackStatus) => void = () => {};
  const handle: PlaybackHandle = {
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(async () => {}),
    rate: vi.fn(),
    release: vi.fn(),
    subscribe: (fn) => {
      listener = fn;
      return () => {};
    },
  };
  return {
    handle,
    emit: (patch: Partial<PlaybackStatus> = {}) =>
      listener({
        position: 0,
        duration: 20,
        playing: true,
        buffering: false,
        finished: false,
        ...patch,
      }),
  };
}
describe("voice playback", () => {
  it("releases late acquisition without starting it after stop and new playback", async () => {
    let resolve!: (h: PlaybackHandle) => void;
    const stale = fake(),
      fresh = fake();
    const acquire = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (resolve = r)))
      .mockResolvedValueOnce(fresh.handle);
    const p = new VoicePlayback({ acquire });
    const old = p.play(["old"], new AbortController().signal);
    p.stop();
    const next = p.play(["new"], new AbortController().signal);
    await flush();
    resolve(stale.handle);
    await flush();
    expect(stale.handle.release).toHaveBeenCalledOnce();
    expect(stale.handle.play).not.toHaveBeenCalled();
    expect(fresh.handle.play).toHaveBeenCalledOnce();
    p.stop();
    await Promise.all([old, next]);
  });
  it("plays lazily, preserves speed and rewinds across known parts while paused", async () => {
    const one = fake(),
      two = fake(),
      again = fake(),
      prefetched = fake();
    const acquire = vi
      .fn()
      .mockResolvedValueOnce(one.handle)
      .mockResolvedValueOnce(two.handle)
      .mockResolvedValueOnce(again.handle)
      .mockResolvedValueOnce(prefetched.handle);
    const p = new VoicePlayback({ acquire });
    const done = p.play(["one", "two"], new AbortController().signal);
    await flush();
    p.speed(1.25);
    one.emit({ position: 20, finished: true });
    await flush();
    expect(acquire).toHaveBeenCalledTimes(2);
    expect(two.handle.rate).toHaveBeenCalledWith(1.25);
    two.emit({ position: 4 });
    p.toggle();
    await p.rewind();
    await flush();
    expect(again.handle.seek).toHaveBeenCalledWith(14);
    expect(again.handle.play).not.toHaveBeenCalled();
    expect(p.getState().phase).toBe("paused");
    p.toggle();
    expect(again.handle.play).toHaveBeenCalled();
    expect(one.handle.release).toHaveBeenCalledOnce();
    expect(two.handle.release).toHaveBeenCalledOnce();
    p.stop();
    await done;
  });
  it("settles completion and permits replay without retaining resources", async () => {
    const h = fake(),
      h2 = fake();
    const p = new VoicePlayback({
      acquire: vi.fn().mockResolvedValueOnce(h.handle).mockResolvedValueOnce(h2.handle),
    });
    const first = p.play(["one"], new AbortController().signal);
    await flush();
    h.emit({ finished: true });
    await first;
    expect(h.handle.release).toHaveBeenCalledOnce();
    const replay = p.play(["one"], new AbortController().signal);
    await flush();
    expect(h2.handle.play).toHaveBeenCalled();
    p.stop();
    await replay;
  });
  it("remains paused without a playback deadline", async () => {
    vi.useFakeTimers();
    try {
      const h = fake();
      const p = new VoicePlayback({ acquire: vi.fn().mockResolvedValue(h.handle) });
      const done = p.play(["one"], new AbortController().signal);
      await flush();
      h.emit();
      p.toggle();
      vi.advanceTimersByTime(900000);
      expect(p.getState().phase).toBe("paused");
      expect(h.handle.release).not.toHaveBeenCalled();
      p.toggle();
      expect(h.handle.play).toHaveBeenCalledTimes(2);
      p.stop();
      await done;
    } finally {
      vi.useRealTimers();
    }
  });
  it("ignores initial and buffering statuses and automatically advances", async () => {
    const one = fake(),
      two = fake();
    const p = new VoicePlayback({
      acquire: vi.fn().mockResolvedValueOnce(one.handle).mockResolvedValueOnce(two.handle),
    });
    const done = p.play(["one", "two"], new AbortController().signal);
    await flush();
    one.emit({ playing: false });
    expect(p.getState().phase).toBe("preparing");
    one.emit({ playing: true });
    one.emit({ playing: false, buffering: true });
    expect(p.getState().phase).toBe("preparing");
    one.emit({ playing: true });
    one.emit({ finished: true });
    await flush();
    expect(two.handle.play).toHaveBeenCalledOnce();
    p.stop();
    await done;
  });
  it.each(["resolve", "reject"] as const)(
    "ignores late seek %s after advancing to the next handle",
    async (outcome) => {
      let resolve!: () => void, reject!: (e: Error) => void;
      const one = fake(),
        two = fake();
      vi.mocked(one.handle.seek).mockImplementation(
        () =>
          new Promise<void>((yes, no) => {
            resolve = yes;
            reject = no;
          }),
      );
      const p = new VoicePlayback({
        acquire: vi.fn().mockResolvedValueOnce(one.handle).mockResolvedValueOnce(two.handle),
      });
      const done = p.play(["one", "two"], new AbortController().signal);
      await flush();
      one.emit({ position: 15 });
      const seeking = p.rewind();
      one.emit({ position: 20, finished: true });
      await flush();
      two.emit({ position: 3 });
      if (outcome === "resolve") resolve();
      else reject(new Error());
      await seeking;
      expect(p.getState().position).toBe(3);
      expect(p.getState().phase).toBe("playing");
      expect(two.handle.release).not.toHaveBeenCalled();
      p.stop();
      await done;
    },
  );
  it("ignores a delayed pause after resume, advances, and recognizes a later interruption", async () => {
    const one = fake(),
      two = fake();
    const p = new VoicePlayback({
      acquire: vi.fn().mockResolvedValueOnce(one.handle).mockResolvedValueOnce(two.handle),
    });
    const done = p.play(["one", "two"], new AbortController().signal);
    await flush();
    one.emit({ playing: true });
    p.toggle();
    p.toggle();
    one.emit({ playing: false });
    expect(p.getState().phase).toBe("playing");
    one.emit({ playing: true });
    expect(p.getState().phase).toBe("playing");
    one.emit({ finished: true });
    await flush();
    expect(two.handle.play).toHaveBeenCalledOnce();
    two.emit({ playing: true });
    two.emit({ playing: false });
    expect(p.getState().phase).toBe("paused");
    p.stop();
    await done;
  });
  it("keeps a second pause requested before resume confirmation", async () => {
    const h = fake();
    const p = new VoicePlayback({ acquire: vi.fn().mockResolvedValue(h.handle) });
    const done = p.play(["one"], new AbortController().signal);
    await flush();
    h.emit({ playing: true });
    p.toggle();
    p.toggle();
    p.toggle();
    h.emit({ playing: true });
    expect(p.getState().phase).toBe("paused");
    expect(h.handle.pause).toHaveBeenCalledTimes(2);
    p.stop();
    await done;
  });
  it("releases the handle even if unsubscribe throws", async () => {
    const h = fake();
    h.handle.subscribe = () => () => {
      throw new Error();
    };
    const p = new VoicePlayback({ acquire: vi.fn().mockResolvedValue(h.handle) });
    const done = p.play(["one"], new AbortController().signal);
    await flush();
    p.stop();
    await done;
    expect(h.handle.release).toHaveBeenCalledOnce();
  });
  it("releases and rejects on seek or network errors", async () => {
    const h = fake();
    vi.mocked(h.handle.seek).mockRejectedValue(new Error());
    const p = new VoicePlayback({ acquire: vi.fn().mockResolvedValue(h.handle) });
    const done = p.play(["one"], new AbortController().signal);
    await flush();
    h.emit({ position: 15 });
    await p.rewind();
    await expect(done).rejects.toThrow();
    expect(h.handle.release).toHaveBeenCalledOnce();
    const failed = new VoicePlayback({ acquire: vi.fn().mockRejectedValue(new Error()) });
    await expect(failed.play(["one"], new AbortController().signal)).rejects.toThrow();
  });
});

it("prefetches only the next part and distinguishes stop from natural finish", async () => {
  const a = fake(),
    b = fake(),
    c = fake();
  const acquire = vi
    .fn()
    .mockResolvedValueOnce(a.handle)
    .mockResolvedValueOnce(b.handle)
    .mockResolvedValueOnce(c.handle);
  const p = new VoicePlayback({ acquire });
  const done = p.play(["a", "b", "c"], new AbortController().signal);
  await flush();
  expect(acquire).toHaveBeenCalledTimes(2);
  expect(b.handle.play).not.toHaveBeenCalled();
  a.emit({ finished: true });
  await flush();
  expect(a.handle.release).toHaveBeenCalledOnce();
  expect(b.handle.play).toHaveBeenCalledOnce();
  expect(acquire).toHaveBeenCalledTimes(3);
  p.stop();
  expect(await done).toBe("stopped");
  expect(b.handle.release).toHaveBeenCalledOnce();
  expect(c.handle.release).toHaveBeenCalledOnce();
  const h = fake(),
    q = new VoicePlayback({ acquire: async () => h.handle });
  const natural = q.play(["one"], new AbortController().signal);
  await flush();
  h.emit({ finished: true });
  expect(await natural).toBe("finished");
});

it("cancels obsolete in-flight prefetch on rewind and releases late acquisition", async () => {
  const a = fake(),
    b = fake(),
    late = fake(),
    again = fake(),
    next = fake();
  let resolveLate!: (h: PlaybackHandle) => void;
  let staleSignal!: AbortSignal;
  const acquire = vi
    .fn()
    .mockResolvedValueOnce(a.handle)
    .mockResolvedValueOnce(b.handle)
    .mockImplementationOnce((_text, signal) => {
      staleSignal = signal;
      return new Promise((r) => {
        resolveLate = r;
      });
    })
    .mockResolvedValueOnce(again.handle)
    .mockResolvedValueOnce(next.handle);
  const p = new VoicePlayback({ acquire });
  const done = p.play(["a", "b", "c"], new AbortController().signal);
  await flush();
  a.emit({ position: 20, duration: 20, finished: true });
  await flush();
  b.emit({ position: 4 });
  expect(staleSignal.aborted).toBe(false);
  await p.rewind();
  await flush();
  expect(staleSignal.aborted).toBe(true);
  expect(again.handle.seek).toHaveBeenCalledWith(14);
  resolveLate(late.handle);
  await flush();
  expect(late.handle.release).toHaveBeenCalledOnce();
  expect(late.handle.play).not.toHaveBeenCalled();
  p.stop();
  await done;
});

describe("a program that stays open", () => {
  function open() {
    const handles: ReturnType<typeof fake>[] = [];
    const acquire = vi.fn(async (_text: string) => {
      const next = fake();
      handles.push(next);
      return next.handle;
    });
    const p = new VoicePlayback({ acquire });
    return { p, handles, asked: () => acquire.mock.calls.map(([text]) => text) };
  }

  it("waits for more, and ends when nothing follows", async () => {
    const { p, handles, asked } = open();
    const ended = vi.fn();
    const done = p.play(["one"], new AbortController().signal, true).then(ended);
    await flush();
    handles[0].emit({ finished: true });
    await flush();
    expect(p.getState().phase).toBe("waiting");
    expect(handles[0].handle.release).toHaveBeenCalledOnce();
    p.append(["two"]);
    await flush();
    expect(handles[1].handle.play).toHaveBeenCalledOnce();
    p.finish();
    p.append(["too late"]);
    expect(ended).not.toHaveBeenCalled();
    handles[1].emit({ finished: true });
    await done;
    expect(ended).toHaveBeenCalledWith("finished");
    expect(asked()).toEqual(["one", "two"]);
    p.append(["late"]);
    p.finish();
    await flush();
    expect(asked()).toEqual(["one", "two"]);
    expect(p.getState().phase).toBe("idle");
  });

  it("ends at once when it was waiting", async () => {
    const { p, handles } = open();
    const done = p.play(["one"], new AbortController().signal, true);
    await flush();
    handles[0].emit({ finished: true });
    p.finish();
    expect(await done).toBe("finished");
  });

  it("asks for one part ahead, and joins what comes after it", async () => {
    const { p, handles, asked } = open();
    void p.play(["one"], new AbortController().signal, true);
    p.append(["two"]); // while the first part is still prepared
    p.append(["three"]);
    await flush();
    expect(asked()).toEqual(["one", "two three"]);
    p.append(["four"]);
    p.append(["five", "x".repeat(1995)]);
    await flush();
    expect(asked()).toHaveLength(2);
    handles[0].emit({ finished: true });
    await flush();
    expect(asked()[2]).toBe("four five");
    handles[1].emit({ finished: true });
    await flush();
    expect(asked()[3]).toHaveLength(1995);
    expect(p.getState()).toMatchObject({ part: 2, count: 4 });
  });

  it("takes nothing more after a stop or an error", async () => {
    const { p, handles, asked } = open();
    const stop = new AbortController();
    const stopped = p.play(["one"], stop.signal, true);
    await flush();
    handles[0].emit({ finished: true });
    stop.abort();
    expect(await stopped).toBe("stopped");
    p.append(["late"]);
    const failed = p.play(["two"], new AbortController().signal, true);
    await flush();
    handles[1].emit({ error: true });
    await expect(failed).rejects.toThrow("Playback failed");
    p.append(["late"]);
    p.finish();
    await flush();
    expect(asked()).toEqual(["one", "two"]);
  });
});
