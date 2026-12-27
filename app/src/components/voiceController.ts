import { VoiceActivity, type VadFeedback } from "./voiceActivity";
export type VoicePhase =
  | "idle"
  | "permission"
  | "recording"
  | "transcribing"
  | "sending"
  | "sent"
  | "playing"
  | "error"
  | "paused"
  | "cooldown";
export class DefiniteVoiceSendError extends Error {}
type VoiceImages = Array<{ path: string; mime: string }>;
export type VoiceState = {
  phase: VoicePhase;
  error: string | null;
  notice: string | null;
  activity: VadFeedback | null;
};
export type VoiceAdapters = {
  valid: () => boolean;
  /** Whether the chat can go on, so that listening makes sense. */
  ready?: () => boolean;
  /** Whether a message can be sent now. */
  captureReady?: () => boolean;
  permission: () => Promise<boolean>;
  prepare: () => Promise<void>;
  start: () => void;
  stop: () => Promise<string | null>;
  discard: () => Promise<void>;
  transcribe: (uri: string, signal: AbortSignal) => Promise<string>;
  send: (text: string, valid: () => boolean, images?: VoiceImages) => Promise<void>;
  play: (text: string, signal: AbortSignal) => Promise<void | "finished" | "stopped">;
  stopPlayback: () => void;
};
const NEEDS_ATTENTION = "Conversation paused because the chat needs attention.";
const NO_SPEECH = "No speech detected. Tap Resume to try again.";

/** A hands-free conversation, or without one only the reading of a reply. */
export class VoiceController {
  private generation = 0;
  private earlyReply: string | null = null;
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private operation: Promise<void> = Promise.resolve();
  private conversation = false;
  private pending = false;
  private silenceRetries = 0;
  private vad: VoiceActivity | null = null;
  private state: VoiceState = { phase: "idle", error: null, notice: null, activity: null };
  private listeners = new Set<() => void>();
  constructor(private adapter: VoiceAdapters) {}
  getState = () => this.state;
  hasPending = () => this.pending;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<VoiceState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private current(generation: number) {
    return generation === this.generation && this.adapter.valid();
  }
  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  private async discard() {
    try {
      await this.adapter.discard();
    } catch {}
  }
  /** Stops what runs. The next capture waits until the recorder is free. */
  private halt() {
    this.generation++;
    this.controller?.abort();
    this.controller = null;
    this.clearTimer();
    this.vad = null;
    this.adapter.stopPlayback();
    const prior = this.operation;
    const cleanup = this.discard();
    this.operation = Promise.all([prior.catch(() => {}), cleanup]).then(() => {});
  }
  end = () => {
    this.halt();
    this.earlyReply = null;
    this.conversation = false;
    this.pending = false;
    this.set({ phase: "idle", error: null, notice: null, activity: null });
    return this.operation;
  };
  private start = async () => {
    if (this.state.phase !== "idle" || !this.adapter.valid()) return;
    const gen = ++this.generation;
    this.controller?.abort();
    this.controller = new AbortController();
    this.adapter.stopPlayback();
    this.set({ phase: "permission", error: null, notice: null, activity: null });
    const work = this.operation
      .catch(() => {})
      .then(async () => {
        if (!this.current(gen)) return;
        try {
          const allowed = await this.adapter.permission();
          if (!this.current(gen)) return;
          if (!allowed) {
            this.pause("Microphone permission is needed.");
            return;
          }
          await this.adapter.prepare();
          if (!this.current(gen)) {
            await this.discard();
            return;
          }
          this.adapter.start();
          if (!this.current(gen)) {
            await this.discard();
            return;
          }
          this.vad = new VoiceActivity();
          this.set({ phase: "recording" });
          this.timer = setTimeout(() => {
            if (this.vad?.hasSpeech()) void this.stop();
            else void this.noSpeech();
          }, 60000);
        } catch {
          await this.discard();
          if (this.current(gen)) this.pause("Could not start recording. Tap Resume to try again.");
        }
      });
    this.operation = work;
    await work;
  };
  private ready() {
    return this.adapter.valid() && (this.adapter.ready?.() ?? true);
  }
  private canCapture() {
    return this.ready() && (this.adapter.captureReady?.() ?? true);
  }
  startConversation = () => {
    this.conversation = true;
    if (this.pending || !this.canCapture()) {
      this.set({
        phase: "paused",
        notice: "Resolve the pending turn or return to a ready chat before resuming.",
      });
      return;
    }
    this.silenceRetries = 0;
    void this.start();
  };
  resume = () => {
    if (!this.conversation || this.pending || !this.canCapture()) return;
    this.silenceRetries = 0;
    this.set({ phase: "idle", notice: null, error: null });
    void this.start();
  };
  pause = (reason = "Conversation paused. Tap Resume to continue.") => {
    if (!this.conversation) return;
    this.halt();
    this.set({ phase: "paused", notice: reason, error: null, activity: null });
    return this.operation;
  };
  interruptAndSpeak = () => {
    if (this.state.phase !== "playing") return;
    this.pause();
    this.resume();
  };
  waitForCleanup = () => this.operation;
  meter = (now: number, level: number | undefined) => {
    if (this.state.phase !== "recording" || !this.vad) return;
    if (!this.ready()) {
      this.pause(NEEDS_ATTENTION);
      return;
    }
    const result = this.vad.sample(now, level);
    if (result !== "unavailable") this.set({ activity: this.vad.feedback() });
    if (result === "unavailable")
      this.pause("Microphone metering is unavailable. Tap Resume to try again.");
    else if (result === "endpoint") void this.stop();
    else if (result === "no-speech") void this.noSpeech();
  };
  /** Listens again, but not without an end. */
  private listenAgain() {
    if (++this.silenceRetries > 2) {
      this.pause(NO_SPEECH);
      return;
    }
    this.set({ phase: "idle" });
    void this.start();
  }
  private noSpeech = () => {
    if (this.state.phase !== "recording") return;
    this.clearTimer();
    this.set({ phase: "transcribing" });
    const gen = this.generation;
    const work = (async () => {
      await this.discard();
      if (this.current(gen)) this.listenAgain();
    })();
    this.operation = work;
    return work;
  };
  /** Ends the recording and sends what was said. */
  stop = async () => {
    if (this.state.phase !== "recording") return;
    const gen = this.generation,
      signal = this.controller!.signal;
    this.clearTimer();
    this.set({ phase: "transcribing", error: null, activity: null });
    let said = "";
    const work = this.operation
      .catch(() => {})
      .then(async () => {
        try {
          const uri = await this.adapter.stop();
          if (!this.current(gen)) return;
          if (!uri) throw new Error();
          const text = await this.adapter.transcribe(uri, signal);
          if (!this.current(gen)) return;
          await this.discard();
          if (!this.current(gen)) return;
          if (text.trim()) said = text;
          else this.listenAgain();
        } catch {
          if (this.current(gen)) this.pause("Could not transcribe. Tap Resume to try again.");
        } finally {
          await this.discard();
        }
      });
    this.operation = work;
    await work;
    if (!said || !this.current(gen)) return;
    if (!this.canCapture()) {
      this.pause(NEEDS_ATTENTION);
      return;
    }
    this.silenceRetries = 0;
    await this.submit(said);
  };
  /** The turn ended without a reply to speak, or takes too long. */
  settle = (timedOut = false) => {
    if (!this.conversation) return;
    if (!timedOut) this.pending = false;
    if (this.adapter.valid())
      this.pause("The reply ended or timed out. Check chat before resuming.");
  };
  sendImages = async (images: VoiceImages) => {
    if (
      !images.length ||
      !this.conversation ||
      this.state.phase !== "paused" ||
      this.pending ||
      !this.canCapture()
    )
      return false;
    return this.submit("", images);
  };
  private submit = async (text: string, images?: VoiceImages) => {
    const gen = this.generation;
    this.pending = true;
    this.earlyReply = null;
    this.set({ phase: "sending", error: null, notice: null });
    try {
      await this.adapter.send(text, () => this.current(gen), images);
      if (this.current(gen)) {
        this.set({ phase: "sent" });
        const reply = this.earlyReply;
        this.earlyReply = null;
        if (reply) void this.reply(reply);
      }
      return true;
    } catch (error) {
      const definite = error instanceof DefiniteVoiceSendError;
      if (definite) this.pending = false;
      if (this.current(gen))
        this.pause(
          definite
            ? "Could not save the message. Tap Resume to try again."
            : "The message may still be pending. Check chat before resuming.",
        );
      return false;
    }
  };
  stopReading = () => {
    if (this.conversation || this.state.phase !== "playing") return;
    this.generation++;
    this.controller?.abort();
    this.controller = null;
    this.adapter.stopPlayback();
    this.set({ phase: "idle", error: null });
  };
  private rearm(gen: number) {
    this.clearTimer();
    this.set({ phase: "cooldown", error: null });
    this.timer = setTimeout(() => {
      if (!this.current(gen)) return;
      if (this.canCapture()) {
        this.set({ phase: "idle" });
        void this.start();
      } else this.pause(NEEDS_ATTENTION);
    }, 400);
  }
  /** Speaks the reply to what was said, and then listens again. */
  reply = async (text: string) => {
    if (!this.conversation) return;
    this.pending = false;
    if (this.state.phase === "sending") {
      this.earlyReply = text;
      return;
    }
    if (this.state.phase === "paused") return;
    if (!this.ready()) {
      this.pause(NEEDS_ATTENTION);
      return;
    }
    await this.play(text);
  };
  /** Reads a reply outside a conversation, from its start. */
  read = async (text: string) => {
    if (this.conversation) return;
    this.stopReading();
    await this.play(text);
  };
  private play = async (text: string) => {
    if (!this.adapter.valid() || !["idle", "sent", "error"].includes(this.state.phase)) return;
    const gen = ++this.generation;
    this.controller?.abort();
    this.controller = new AbortController();
    this.adapter.stopPlayback();
    this.set({ phase: "playing", error: null });
    try {
      const result = await this.adapter.play(text, this.controller.signal);
      if (!this.current(gen)) return;
      if (!this.conversation) this.set({ phase: "idle" });
      else if (result === "finished") this.rearm(gen);
      else this.pause("Speech stopped. Tap Resume to continue.");
    } catch {
      if (!this.current(gen)) return;
      if (this.conversation) this.pause("Could not play the reply. Tap Resume to continue.");
      else this.set({ phase: "error", error: "Could not play this reply. Please try again." });
    }
  };
}
