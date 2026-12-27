import { describe, expect, it, vi } from "vitest";
import { VoiceController, DefiniteVoiceSendError, type VoiceAdapters } from "./voiceController";
import { turnIsOver, VoiceCorrelation } from "./voiceCorrelation";
import { registerVoiceCleanup, waitVoiceCleanup } from "./voiceAudioMode";
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fixture() {
  let valid = true;
  const adapter: VoiceAdapters = {
    valid: () => valid,
    permission: vi.fn(async () => true),
    prepare: vi.fn(async () => {}),
    start: vi.fn(),
    stop: vi.fn(async () => "file"),
    discard: vi.fn(async () => {}),
    transcribe: vi.fn(async () => "hello"),
    send: vi.fn(async () => {}),
    play: vi.fn(async () => {}),
    stopPlayback: vi.fn(),
  };
  return {
    adapter,
    controller: new VoiceController(adapter),
    invalidate: () => {
      valid = false;
    },
  };
}
type Fixture = ReturnType<typeof fixture>;
const phase = (f: Fixture) => f.controller.getState().phase;
/** Opens a conversation that listens. */
async function listening(f: Fixture) {
  f.controller.startConversation();
  await f.controller.waitForCleanup();
  expect(phase(f)).toBe("recording");
}
describe("voice ownership and lifecycle", () => {
  it("cancels before permission and cleans up a late prepare", async () => {
    const f = fixture(),
      permission = deferred<boolean>();
    f.adapter.permission = () => permission.promise;
    f.controller.startConversation();
    const ended = f.controller.end();
    permission.resolve(true);
    await ended;
    expect(f.adapter.prepare).not.toHaveBeenCalled();
    expect(f.adapter.start).not.toHaveBeenCalled();
    const prepare = deferred<void>();
    f.adapter.permission = async () => true;
    f.adapter.prepare = vi.fn(() => prepare.promise);
    f.controller.startConversation();
    await vi.waitFor(() => expect(f.adapter.prepare).toHaveBeenCalled());
    const again = f.controller.end();
    prepare.resolve();
    await again;
    expect(f.adapter.start).not.toHaveBeenCalled();
    expect(f.adapter.discard).toHaveBeenCalled();
  });
  it("ignores late STT after endpoint/chat change and always discards audio", async () => {
    const f = fixture(),
      stt = deferred<string>();
    f.adapter.transcribe = () => stt.promise;
    await listening(f);
    const stop = f.controller.stop();
    await Promise.resolve();
    f.invalidate();
    stt.resolve("private");
    await stop;
    expect(f.adapter.send).not.toHaveBeenCalled();
    expect(f.adapter.discard).toHaveBeenCalled();
  });
  it("end aborts playback and stops foreground resources immediately", async () => {
    const f = fixture(),
      play = deferred<void>();
    let signal!: AbortSignal;
    f.adapter.play = (_text, s) => {
      signal = s;
      return play.promise;
    };
    const p = f.controller.read("hello");
    f.controller.end();
    expect(signal.aborted).toBe(true);
    expect(f.adapter.stopPlayback).toHaveBeenCalled();
    expect(f.adapter.discard).toHaveBeenCalled();
    play.resolve();
    await p;
    expect(phase(f)).toBe("idle");
  });
  it("matches only the voice submission or its admission, buffers fast completions, and fires once", () => {
    const found = vi.fn();
    let admission: string | undefined;
    const c = new VoiceCorrelation("mine", () => admission, found);
    c.event({
      type: "message.complete",
      session_id: "other",
      admission_id: "a",
      payload: { text: "bad" },
    });
    c.event({
      type: "message.complete",
      session_id: "mine",
      admission_id: "other",
      payload: { text: "bad" },
    });
    c.event({
      type: "message.complete",
      session_id: "mine",
      admission_id: "a",
      payload: { text: "good" },
    });
    c.bind("submission");
    expect(found).not.toHaveBeenCalled();
    admission = "a";
    c.refresh();
    expect(found).toHaveBeenCalledTimes(1);
    expect(found.mock.calls[0][0].payload.text).toBe("good");
    c.event({ type: "message.complete", session_id: "mine", admission_id: "a" });
    expect(found).toHaveBeenCalledTimes(1);
    const early = vi.fn(),
      d = new VoiceCorrelation("mine", () => undefined, early);
    d.event({
      type: "message.complete",
      session_id: "mine",
      payload: { persisted_turn: { submission_id: "exact" } },
    });
    d.bind("exact");
    expect(early).toHaveBeenCalledTimes(1);
  });
});

describe("interleaved capture and playback", () => {
  it("serializes restart behind a cancelled late prepare and cleanup", async () => {
    const f = fixture(),
      prepared = deferred<void>(),
      cleaned = deferred<void>();
    let calls = 0;
    f.adapter.prepare = vi.fn(() => {
      calls++;
      return calls === 1 ? prepared.promise : Promise.resolve();
    });
    let discards = 0;
    f.adapter.discard = vi.fn(() => {
      discards++;
      return discards === 1 ? Promise.resolve() : cleaned.promise;
    });
    f.controller.startConversation();
    await vi.waitFor(() => expect(f.adapter.prepare).toHaveBeenCalledTimes(1));
    f.controller.end();
    f.controller.startConversation();
    prepared.resolve();
    await vi.waitFor(() => expect(discards).toBeGreaterThanOrEqual(2));
    expect(f.adapter.prepare).toHaveBeenCalledTimes(1);
    expect(f.adapter.start).not.toHaveBeenCalled();
    cleaned.resolve();
    await f.controller.waitForCleanup();
    expect(f.adapter.prepare).toHaveBeenCalledTimes(2);
    expect(f.adapter.start).toHaveBeenCalledTimes(1);
    f.controller.end();
  });
  it("does not speak a late reply once it listens again", async () => {
    const f = fixture(),
      permission = deferred<boolean>();
    f.adapter.permission = () => permission.promise;
    f.controller.startConversation();
    await f.controller.reply("late reply");
    expect(f.adapter.play).not.toHaveBeenCalled();
    permission.resolve(true);
    await f.controller.waitForCleanup();
    expect(phase(f)).toBe("recording");
    f.controller.end();
  });
  it("stops reading a reply", async () => {
    const f = fixture(),
      play = deferred<void>();
    let signal!: AbortSignal;
    f.adapter.play = (_text, s) => {
      signal = s;
      return play.promise;
    };
    const pending = f.controller.read("reply");
    f.controller.stopReading();
    expect(signal.aborted).toBe(true);
    expect(phase(f)).toBe("idle");
    play.resolve();
    await pending;
    expect(phase(f)).toBe("idle");
  });
});

it("does not start a new capture while end is still stopping the prior recorder", async () => {
  const f = fixture(),
    cleanup = deferred<void>();
  let count = 0;
  f.adapter.discard = vi.fn(() => (++count === 1 ? cleanup.promise : Promise.resolve()));
  await listening(f);
  expect(f.adapter.start).toHaveBeenCalledTimes(1);
  f.controller.end();
  f.controller.startConversation();
  await Promise.resolve();
  await Promise.resolve();
  expect(f.adapter.start).toHaveBeenCalledTimes(1);
  cleanup.resolve();
  await f.controller.waitForCleanup();
  expect(f.adapter.start).toHaveBeenCalledTimes(2);
  f.controller.end();
});

it("late completion of stopped playback cannot end newer playback", async () => {
  const f = fixture(),
    first = deferred<void>(),
    second = deferred<void>();
  let calls = 0;
  f.adapter.play = vi.fn(() => (++calls === 1 ? first.promise : second.promise));
  const one = f.controller.read("old");
  // Reads from the start.
  const two = f.controller.read("new");
  first.resolve();
  await one;
  expect(phase(f)).toBe("playing");
  second.resolve();
  await two;
  expect(phase(f)).toBe("idle");
});

it("says when a reply cannot be read, and reads it again", async () => {
  const f = fixture();
  f.adapter.play = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue("finished");
  await f.controller.read("reply");
  expect(f.controller.getState()).toMatchObject({ phase: "error", error: /Could not play/ });
  await f.controller.read("reply");
  expect(f.controller.getState()).toMatchObject({ phase: "idle", error: null });
  // Without a conversation nothing listens.
  f.controller.pause();
  f.controller.resume();
  f.controller.settle();
  await f.controller.reply("reply");
  expect(phase(f)).toBe("idle");
  expect(f.adapter.play).toHaveBeenCalledTimes(2);
  expect(f.adapter.start).not.toHaveBeenCalled();
});

describe("a turn without a reply to speak", () => {
  for (const saved of [true, false])
    it(`pauses, ${saved ? "after" : "before"} the message is saved`, async () => {
      const f = fixture(),
        save = deferred<void>();
      if (!saved) f.adapter.send = vi.fn(() => save.promise);
      await listening(f);
      const stopped = f.controller.stop();
      await vi.waitFor(() => expect(phase(f)).toBe(saved ? "sent" : "sending"));
      // The reply can still come.
      f.controller.settle(true);
      expect(phase(f)).toBe("paused");
      expect(f.controller.hasPending()).toBe(true);
      f.controller.settle();
      expect(f.controller.hasPending()).toBe(false);
      save.resolve();
      await stopped;
      expect(phase(f)).toBe("paused");
      f.controller.end();
    });
});

it("speaks a reply that comes before the message is saved, once", async () => {
  const f = fixture(),
    save = deferred<void>();
  f.adapter.send = vi.fn(() => save.promise);
  await listening(f);
  const stopped = f.controller.stop();
  await vi.waitFor(() => expect(phase(f)).toBe("sending"));
  await f.controller.reply("early");
  expect(f.adapter.play).not.toHaveBeenCalled();
  // Not after a pause, and not after the next message either.
  f.controller.pause();
  save.resolve();
  await stopped;
  f.controller.resume();
  await f.controller.waitForCleanup();
  await f.controller.stop();
  expect(f.adapter.send).toHaveBeenCalledTimes(2);
  expect(f.adapter.play).not.toHaveBeenCalled();
  f.controller.pause();
  f.controller.settle();

  const next = deferred<void>();
  f.adapter.send = vi.fn(() => next.promise);
  f.controller.resume();
  await f.controller.waitForCleanup();
  const again = f.controller.stop();
  await vi.waitFor(() => expect(phase(f)).toBe("sending"));
  await f.controller.reply("early");
  next.resolve();
  await again;
  expect(f.adapter.play).toHaveBeenCalledTimes(1);
  f.controller.end();
});

it("knows from the chat whether the turn of a message can still come", () => {
  const message = (submission_id: string, status: string, row_ids?: number[]) => ({
    submission_id,
    status,
    row_ids,
  });
  const other = message("other", "accepted");
  expect(turnIsOver([other, message("own", "accepted")], "own")).toBe(false);
  expect(turnIsOver([other, message("own", "accepted", [7])], "own")).toBe(true);
  expect(turnIsOver([other, message("own", "completed")], "own")).toBe(true);
  expect(turnIsOver([other], "own")).toBe(true);
  expect(turnIsOver(undefined, null)).toBe(true);
});

describe("hands-free loop", () => {
  it("discards the recording before sending and keeps pending work paused until its reply", async () => {
    const f = fixture();
    await listening(f);
    await f.controller.stop();
    expect(f.adapter.discard).toHaveBeenCalled();
    expect(vi.mocked(f.adapter.discard).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(f.adapter.send).mock.invocationCallOrder[0],
    );
    expect(f.controller.hasPending()).toBe(true);
    f.controller.pause();
    f.controller.resume();
    expect(phase(f)).toBe("paused");
    await f.controller.reply("done");
    expect(f.controller.hasPending()).toBe(false);
    expect(f.adapter.play).not.toHaveBeenCalled();
    f.controller.end();
  });
  it("goes on after a missed reply once the chat is free again", async () => {
    let free = true,
      over = true;
    const saved = deferred<void>();
    const f = fixture();
    f.adapter.captureReady = () => free;
    f.adapter.turnOver = () => over;
    f.adapter.forgetTurn = vi.fn();
    f.adapter.send = vi.fn(() => saved.promise);
    await listening(f);
    const stopped = f.controller.stop();
    await vi.waitFor(() => expect(phase(f)).toBe("sending"));
    // The chat does not show the message yet.
    f.controller.pause();
    f.controller.resume();
    expect(phase(f)).toBe("paused");
    expect(f.controller.hasPending()).toBe(true);
    saved.resolve();
    await stopped;
    const photo = [{ path: "photo", mime: "image/jpeg" }];
    for (const [isFree, isOver] of [
      [false, false],
      [true, false], // Hermes has the message, and its turn has not started
      [false, true],
    ]) {
      free = isFree;
      over = isOver;
      f.controller.resume();
      expect(f.controller.getState()).toMatchObject({
        phase: "paused",
        notice: expect.stringContaining("Hermes is still working on your message."),
      });
      expect(await f.controller.sendImages(photo)).toBe(false);
      expect(f.controller.hasPending()).toBe(true);
    }
    expect(f.adapter.forgetTurn).not.toHaveBeenCalled();
    free = true;
    f.controller.resume();
    await vi.waitFor(() => expect(phase(f)).toBe("recording"));
    // Or the timeout of the missed turn would end this recording.
    expect(f.adapter.forgetTurn).toHaveBeenCalledTimes(1);
    await f.controller.stop();
    f.controller.pause();
    expect(await f.controller.sendImages(photo)).toBe(true);
    expect(f.adapter.forgetTurn).toHaveBeenCalledTimes(2);
    expect(f.adapter.send).toHaveBeenLastCalledWith("", expect.any(Function), photo);
    f.controller.end();
  });
  it("pauses on missing metering and never resumes on its own", async () => {
    const f = fixture();
    await listening(f);
    f.controller.meter(100, undefined);
    expect(phase(f)).toBe("paused");
    expect(f.adapter.send).not.toHaveBeenCalled();
    f.controller.end();
  });
});

it("only rearms after natural speech and cooldown, and cancels a late cooldown", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    f.adapter.play = async () => "finished";
    f.controller.startConversation();
    for (let i = 0; i < 12; i++) await Promise.resolve();
    expect(phase(f)).toBe("recording");
    await f.controller.stop();
    await f.controller.reply("done");
    expect(phase(f)).toBe("cooldown");
    f.controller.pause();
    vi.advanceTimersByTime(500);
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(phase(f)).toBe("paused");
    expect(f.adapter.start).toHaveBeenCalledTimes(1);
    f.controller.end();
  } finally {
    vi.useRealTimers();
  }
});

it("clears only definite submission failures while preserving ambiguous pending work", async () => {
  for (const definite of [true, false]) {
    const f = fixture();
    f.adapter.send = async () => {
      throw definite ? new DefiniteVoiceSendError() : new Error("unknown");
    };
    await listening(f);
    await f.controller.stop();
    expect(phase(f)).toBe("paused");
    expect(f.controller.hasPending()).toBe(!definite);
    f.controller.end();
  }
});

it("automatically submits a voiced endpoint exactly once despite duplicate stop requests", async () => {
  const f = fixture();
  await listening(f);
  for (let time = 0; time <= 500; time += 100) f.controller.meter(time, -65);
  for (let time = 600; time <= 1000; time += 100) f.controller.meter(time, -20);
  for (let time = 1100; time <= 2400; time += 100) f.controller.meter(time, -65);
  await f.controller.stop();
  await vi.waitFor(() => expect(phase(f)).toBe("sent"));
  expect(f.adapter.stop).toHaveBeenCalledTimes(1);
  expect(f.adapter.transcribe).toHaveBeenCalledTimes(1);
  expect(f.adapter.send).toHaveBeenCalledTimes(1);
  f.controller.end();
});
it("bounds silent re-arms without sending silence to transcription", async () => {
  const f = fixture();
  f.controller.startConversation();
  for (let capture = 0; capture < 3; capture++) {
    await vi.waitFor(() => expect(phase(f)).toBe("recording"));
    for (let time = 0; time <= 8000; time += 100) f.controller.meter(time, -65);
  }
  await vi.waitFor(() => expect(phase(f)).toBe("paused"));
  expect(f.adapter.start).toHaveBeenCalledTimes(3);
  expect(f.adapter.transcribe).not.toHaveBeenCalled();
  expect(f.adapter.send).not.toHaveBeenCalled();
  f.controller.end();
});
it("pauses if chat readiness changes during transcription and does not auto-send", async () => {
  const f = fixture(),
    stt = deferred<string>();
  let ready = true;
  f.adapter.ready = () => ready;
  f.adapter.transcribe = vi.fn(() => stt.promise);
  await listening(f);
  const stop = f.controller.stop();
  await vi.waitFor(() => expect(f.adapter.transcribe).toHaveBeenCalled());
  ready = false;
  stt.resolve("hello");
  await stop;
  expect(phase(f)).toBe("paused");
  expect(f.adapter.send).not.toHaveBeenCalled();
  f.controller.end();
});
it("starts the next capture after its automatic reply naturally finishes and cools down", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    f.adapter.play = async () => "finished";
    f.controller.startConversation();
    for (let i = 0; i < 12; i++) await Promise.resolve();
    await f.controller.stop();
    await f.controller.reply("done");
    expect(phase(f)).toBe("cooldown");
    await vi.advanceTimersByTimeAsync(400);
    expect(phase(f)).toBe("recording");
    expect(f.adapter.start).toHaveBeenCalledTimes(2);
    f.controller.end();
  } finally {
    vi.useRealTimers();
  }
});
it("shows calibrated speech and pause feedback, then sends exactly once against steady room noise", async () => {
  const f = fixture();
  await listening(f);
  for (let time = 0; time < 500; time += 100) f.controller.meter(time, -35);
  expect(f.controller.getState().activity?.phase).toBe("calibrating");
  f.controller.meter(500, -35);
  expect(f.controller.getState().activity?.phase).toBe("listening");
  for (let time = 600; time <= 1000; time += 100) f.controller.meter(time, -18);
  expect(f.controller.getState().activity?.phase).toBe("speaking");
  for (let time = 1100; time <= 1800; time += 100) f.controller.meter(time, -35);
  expect(f.controller.getState().activity?.phase).toBe("pause");
  expect(f.controller.getState().activity?.pauseProgress).toBeGreaterThan(0);
  for (let time = 1900; time <= 2400; time += 100) f.controller.meter(time, -35);
  await vi.waitFor(() => expect(phase(f)).toBe("sent"));
  expect(f.controller.getState()).toMatchObject({ activity: null });
  expect(f.adapter.send).toHaveBeenCalledTimes(1);
  expect(f.adapter.send).toHaveBeenCalledWith("hello", expect.any(Function), undefined);
  expect(f.adapter.stop).toHaveBeenCalledTimes(1);
  f.controller.end();
});
it("a pause while Hermes speaks lasts until resume", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(),
      pending = deferred<"finished">();
    let signal!: AbortSignal;
    f.adapter.play = (_text, s) => {
      signal = s;
      return pending.promise;
    };
    f.controller.startConversation();
    await vi.advanceTimersByTimeAsync(0);
    await f.controller.stop();
    const reply = f.controller.reply("reply");
    expect(phase(f)).toBe("playing");
    f.controller.pause();
    expect(signal.aborted).toBe(true);
    expect(phase(f)).toBe("paused");
    pending.resolve("finished");
    await reply;
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.adapter.start).toHaveBeenCalledTimes(1);
    f.controller.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.adapter.start).toHaveBeenCalledTimes(2);
    f.controller.end();
  } finally {
    vi.useRealTimers();
  }
});

it("interrupts playback before starting capture and ignores late playback completion", async () => {
  const f = fixture(),
    playback = deferred<void>(),
    cleanup = deferred<void>();
  f.adapter.play = vi.fn(() => playback.promise);
  await listening(f);
  await f.controller.stop();
  await vi.waitFor(() => expect(phase(f)).toBe("sent"));
  const speaking = f.controller.reply("answer");
  await vi.waitFor(() => expect(phase(f)).toBe("playing"));
  f.adapter.discard = vi.fn(() => cleanup.promise);
  const previous = (f.adapter.stopPlayback as ReturnType<typeof vi.fn>).mock.calls.length;
  f.controller.interruptAndSpeak();
  expect((f.adapter.stopPlayback as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(
    previous,
  );
  expect(phase(f)).toBe("permission");
  playback.resolve();
  await speaking;
  expect(f.adapter.start).toHaveBeenCalledTimes(1);
  cleanup.resolve();
  await vi.waitFor(() => expect(f.adapter.start).toHaveBeenCalledTimes(2));
  f.controller.end();
});

it("sends room images once through the correlated voice turn and speaks its reply", async () => {
  const f = fixture(),
    saved = deferred<void>();
  f.adapter.send = vi.fn(() => saved.promise);
  await listening(f);
  f.controller.pause();
  await f.controller.waitForCleanup();
  const first = f.controller.sendImages([{ path: "B", mime: "image/jpeg" }]);
  const second = await f.controller.sendImages([{ path: "B", mime: "image/jpeg" }]);
  expect(second).toBe(false);
  expect(f.adapter.send).toHaveBeenCalledTimes(1);
  expect(f.adapter.send).toHaveBeenCalledWith("", expect.any(Function), [
    { path: "B", mime: "image/jpeg" },
  ]);
  saved.resolve();
  expect(await first).toBe(true);
  await f.controller.reply("answer");
  expect(f.adapter.play).toHaveBeenCalledWith("answer", expect.any(AbortSignal));
  f.controller.end();
});

it("blocks the next controller until a previous late prepare has drained", async () => {
  const old = fixture(),
    next = fixture(),
    prepare = deferred<void>();
  old.adapter.prepare = vi.fn(() => prepare.promise);
  next.adapter.prepare = vi.fn(async () => {
    await waitVoiceCleanup();
  });
  old.controller.startConversation();
  await vi.waitFor(() => expect(old.adapter.prepare).toHaveBeenCalled());
  registerVoiceCleanup(old.controller.end());
  next.controller.startConversation();
  await Promise.resolve();
  expect(next.adapter.start).not.toHaveBeenCalled();
  prepare.resolve();
  await vi.waitFor(() => expect(next.adapter.start).toHaveBeenCalledTimes(1));
  next.controller.end();
});
it("settles a terminal turn while backgrounded without playback or automatic rearm", async () => {
  let foreground = true;
  const f = fixture();
  f.adapter.valid = () => foreground;
  await listening(f);
  await f.controller.stop();
  foreground = false;
  f.controller.pause();
  f.controller.settle();
  expect(f.controller.hasPending()).toBe(false);
  expect(f.adapter.play).not.toHaveBeenCalled();
  expect(phase(f)).toBe("paused");
  foreground = true;
  f.controller.resume();
  await vi.waitFor(() => expect(phase(f)).toBe("recording"));
  f.controller.end();
});

it("waits for no-speech cleanup before allowing a handoff", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(),
      cleanup = deferred<void>();
    f.adapter.discard = vi.fn(() => cleanup.promise);
    f.controller.startConversation();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(phase(f)).toBe("recording");
    await vi.advanceTimersByTimeAsync(60000);
    expect(f.adapter.discard).toHaveBeenCalled();
    f.controller.pause();
    let drained = false;
    void f.controller.waitForCleanup().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);
    cleanup.resolve();
    await f.controller.waitForCleanup();
    expect(drained).toBe(true);
    f.controller.end();
  } finally {
    vi.useRealTimers();
  }
});

describe("speech while Hermes still writes", () => {
  /** A conversation whose message was sent. */
  async function sent(ready: () => boolean = () => true) {
    const f = fixture();
    const spoken = deferred<"finished" | "stopped">();
    const adapter = Object.assign(f.adapter, {
      captureReady: vi.fn(ready),
      speak: vi.fn((_words: string, _signal: AbortSignal) => spoken.promise),
      addSpeech: vi.fn(),
      finishSpeech: vi.fn(),
    });
    await listening(f);
    await f.controller.stop();
    expect(phase(f)).toBe("sent");
    return { ...f, adapter, spoken };
  }

  it("adds each part to one program, and listens after the last one", async () => {
    vi.useFakeTimers();
    try {
      const f = await sent();
      f.controller.speakEarly("");
      expect(phase(f)).toBe("sent");
      f.controller.speakEarly("I will look.");
      expect(phase(f)).toBe("playing");
      // The microphone has to wait for the end of the turn, so the orb only stops the voice.
      expect(f.controller.getState().notice).toBe("Tap the orb to stop the voice.");
      f.controller.speakEarly("It is fine.");
      await f.controller.reply("It is fine. Bye.", "Bye.");
      expect(f.controller.getState().notice).toBeNull();
      expect(f.adapter.speak.mock.calls.map(([words]) => words)).toEqual(["I will look."]);
      expect(f.adapter.addSpeech.mock.calls).toEqual([["It is fine."], ["Bye."]]);
      expect(f.adapter.finishSpeech).toHaveBeenCalledOnce();
      expect(f.adapter.play).not.toHaveBeenCalled();
      f.controller.speakEarly("Too late.");
      expect(f.adapter.addSpeech).toHaveBeenCalledTimes(2);
      f.spoken.resolve("finished");
      await vi.advanceTimersByTimeAsync(400);
      expect(phase(f)).toBe("recording");
    } finally {
      vi.useRealTimers();
    }
  });

  it("speaks the whole reply when nothing was said before, and settles without one", async () => {
    let f = await sent();
    await f.controller.reply("All of it.", "of it.");
    expect(f.adapter.play).toHaveBeenCalledWith("All of it.", expect.anything());
    f = await sent();
    await f.controller.reply("", "");
    expect(phase(f)).toBe("paused");
    f = await sent();
    f.controller.speakEarly("It is fine.");
    await f.controller.reply("", "");
    expect(f.adapter.finishSpeech).toHaveBeenCalledOnce();
    expect(phase(f)).toBe("playing");
  });

  it("keeps words that come while the message is saved, unless the reply is there too", async () => {
    for (const whole of [false, true]) {
      const f = fixture();
      const saved = deferred<void>();
      const speak = vi.fn(async () => {});
      Object.assign(f.adapter, { speak, send: () => saved.promise });
      await listening(f);
      const stopped = f.controller.stop();
      await vi.waitFor(() => expect(phase(f)).toBe("sending"));
      f.controller.speakEarly("One.");
      f.controller.speakEarly("Two.");
      if (whole) await f.controller.reply("One. Two. Three.", "Three.");
      expect(speak).not.toHaveBeenCalled();
      saved.resolve();
      await stopped;
      if (whole) expect(f.adapter.play).toHaveBeenCalledWith("One. Two. Three.", expect.anything());
      else expect(speak).toHaveBeenCalledWith("One. Two.", expect.anything());
      expect(speak).toHaveBeenCalledTimes(whole ? 0 : 1);
      await f.controller.end();
    }
  });

  it("stops for good after a pause, an error of the turn or the end of voice", async () => {
    for (const stop of ["pause", "settle", "end"] as const) {
      const f = await sent();
      f.controller.speakEarly("I will look.");
      const signal = f.adapter.speak.mock.calls[0][1];
      const stops = vi.mocked(f.adapter.stopPlayback).mock.calls.length;
      f.controller[stop]();
      expect(signal.aborted).toBe(true);
      expect(f.adapter.stopPlayback).toHaveBeenCalledTimes(stops + 1);
      f.controller.speakEarly("More.");
      await f.controller.reply("The reply.", "The reply.");
      expect(f.adapter.addSpeech).not.toHaveBeenCalled();
      expect(f.adapter.play).not.toHaveBeenCalled();
      expect(phase(f)).toBe(stop === "end" ? "idle" : "paused");
    }
  });

  it("says that Hermes still works when a paused conversation cannot go on", async () => {
    const f = await sent();
    f.controller.speakEarly("I will look.");
    f.controller.pause();
    f.controller.resume();
    expect(f.controller.getState()).toMatchObject({
      phase: "paused",
      notice: expect.stringContaining("Hermes is still working on your message."),
    });
    await f.controller.reply("The reply.");
    f.controller.resume();
    await f.controller.waitForCleanup();
    expect(phase(f)).toBe("recording");
  });

  it("is quiet after an interruption, and listens when the turn has ended", async () => {
    vi.useFakeTimers();
    try {
      let free = true;
      const f = await sent(() => free);
      free = false;
      f.controller.speakEarly("I will look.");
      f.controller.interruptAndSpeak();
      expect(f.controller.getState()).toMatchObject({
        phase: "sent",
        notice: "I will listen as soon as Hermes is done.",
      });
      f.controller.speakEarly("More.");
      expect(f.adapter.speak).toHaveBeenCalledOnce();
      await f.controller.reply("The reply.", "The reply.");
      expect(f.adapter.play).not.toHaveBeenCalled();
      // The chat needs a moment until it takes a new message.
      await vi.advanceTimersByTimeAsync(1000);
      expect(phase(f)).toBe("cooldown");
      free = true;
      await vi.advanceTimersByTimeAsync(400);
      expect(phase(f)).toBe("recording");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up when the chat does not become free", async () => {
    vi.useFakeTimers();
    try {
      let free = true;
      const f = await sent(() => free);
      free = false;
      f.controller.speakEarly("Done.");
      await f.controller.reply("Done.", "");
      f.spoken.resolve("finished");
      await vi.advanceTimersByTimeAsync(4000);
      expect(phase(f)).toBe("cooldown");
      await vi.advanceTimersByTimeAsync(400);
      expect(phase(f)).toBe("paused");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what Hermes writes for one submission", () => {
  const delta = (text: string, admission_id: string, session_id = "mine") => ({
    type: "message.delta",
    session_id,
    admission_id,
    payload: { text },
  });
  function correlation() {
    const texts: string[] = [];
    let admission: string | undefined;
    const c = new VoiceCorrelation(
      "mine",
      () => admission,
      (event) => texts.push(`end: ${event.payload.text}`),
      (event) => texts.push(event.payload.text),
    );
    return { c, texts, admit: (id: string) => (admission = id) };
  }

  it("waits for the admission and leaves out other turns and chats", () => {
    const { c, texts, admit } = correlation();
    c.event(delta("one", "a"));
    c.bind("submission");
    c.event(delta("foreign", "b"));
    c.event(delta("elsewhere", "a", "other"));
    c.event({ ...delta("two", "a"), type: "message.interim" });
    c.event({ ...delta("tool", "a"), type: "tool.start" });
    expect(texts).toEqual([]);
    admit("a");
    c.refresh();
    c.event(delta("three", "a"));
    c.event({ ...delta("all", "a"), type: "message.complete" });
    c.event(delta("late", "a"));
    expect(texts).toEqual(["one", "two", "three", "end: all"]);
  });

  it("gives only the end when too much came before the admission", () => {
    const { c, texts, admit } = correlation();
    c.bind("submission");
    for (let i = 0; i < 5001; i++) c.event(delta("x", "a"));
    admit("a");
    c.event(delta("y", "a"));
    c.event({ ...delta("all", "a"), type: "message.complete" });
    expect(texts).toEqual(["end: all"]);
  });
});
