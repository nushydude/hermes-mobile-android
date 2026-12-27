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
  /** Whether the chat shows that the turn of the last message has ended. */
  turnOver?: () => boolean;
  /** Stops waiting for the reply to the last message. */
  forgetTurn?: () => void;
  permission: () => Promise<boolean>;
  prepare: () => Promise<void>;
  start: () => void;
  stop: () => Promise<string | null>;
  discard: () => Promise<void>;
  transcribe: (uri: string, signal: AbortSignal) => Promise<string>;
  send: (text: string, valid: () => boolean, images?: VoiceImages) => Promise<void>;
  play: (text: string, signal: AbortSignal) => Promise<void | "finished" | "stopped">;
  /** Speaks words that `addSpeech` can add to, until `finishSpeech`. */
  speak?: (words: string, signal: AbortSignal) => Promise<void | "finished" | "stopped">;
  addSpeech?: (words: string) => void;
  finishSpeech?: () => void;
  stopPlayback: () => void;
};
const NEEDS_ATTENTION = "Conversation paused because the chat needs attention.";
const NO_SPEECH = "No speech detected. Tap Resume to try again.";
const STILL_WORKING =
  "Hermes is still working on your message. Tap Resume when its reply is in the chat.";
/** How often a new turn waits for the chat to be free, after the last one was spoken. */
const REARM_TRIES = 10;

/** A hands-free conversation, or without one only the reading of a reply. */
export class VoiceController {
  private generation = 0;
  private earlyReply: string | null = null;
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private operation: Promise<void> = Promise.resolve();
  private conversation = false;
  private pending = false;
  private saving = false;
  /** Words that came while the message was still being saved. */
  private earlyWords: string[] = [];
  /** Whether Hermes is spoken while it writes, and whether the user has interrupted that. */
  private speaksEarly = false;
  private interrupted = false;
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
    this.speaksEarly = false;
    this.interrupted = false;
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
  /** Whether the reply to the last message is still to come. Its end can be missed, but the chat shows it. */
  private waits() {
    if (this.pending && !this.saving && this.canCapture() && this.adapter.turnOver?.()) {
      this.pending = false;
      // Its timeout would otherwise end the next recording.
      this.adapter.forgetTurn?.();
    }
    return this.pending;
  }
  startConversation = () => {
    this.conversation = true;
    if (this.waits() || !this.canCapture()) {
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
    if (!this.conversation) return;
    const waits = this.waits();
    if (waits) this.set({ notice: STILL_WORKING });
    if (waits || !this.canCapture()) return;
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
    if (this.pending) {
      // Hermes still works on the turn, so a new message has to wait for its end.
      this.halt();
      this.interrupted = true;
      this.set({ phase: "sent", notice: "I will listen as soon as Hermes is done." });
      return;
    }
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
      this.waits() ||
      !this.canCapture()
    )
      return false;
    return this.submit("", images);
  };
  private submit = async (text: string, images?: VoiceImages) => {
    const gen = this.generation;
    this.pending = this.saving = true;
    this.earlyReply = null;
    this.earlyWords = [];
    this.speaksEarly = false;
    this.interrupted = false;
    this.set({ phase: "sending", error: null, notice: null });
    try {
      await this.adapter.send(text, () => this.current(gen), images);
      this.saving = false;
      if (this.current(gen)) {
        this.set({ phase: "sent" });
        const reply = this.earlyReply;
        const words = this.earlyWords.join(" ");
        this.earlyReply = null;
        this.earlyWords = [];
        if (reply) void this.reply(reply);
        else if (words) this.speakEarly(words);
      }
      return true;
    } catch (error) {
      this.saving = false;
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
  private rearm(gen: number, tries = REARM_TRIES) {
    this.clearTimer();
    this.set({ phase: "cooldown", error: null });
    this.timer = setTimeout(() => {
      if (!this.current(gen)) return;
      if (this.canCapture()) {
        this.set({ phase: "idle" });
        void this.start();
      } else if (tries > 0 && this.ready()) this.rearm(gen, tries - 1);
      else this.pause(NEEDS_ATTENTION);
    }, 400);
  }
  /** Speaks the next words of a turn that goes on. */
  speakEarly = (words: string) => {
    if (!words || !this.conversation || !this.pending || this.interrupted) return;
    if (this.state.phase === "sending") this.earlyWords.push(words);
    else if (this.speaksEarly) this.adapter.addSpeech?.(words);
    else if (this.state.phase === "sent" && this.ready() && this.adapter.speak) {
      this.speaksEarly = true;
      void this.play(words, this.adapter.speak, "Tap the orb to stop the voice.");
    }
  };
  /**
   * Speaks the reply to what was said, and then listens again. `rest` is what is left of it when
   * Hermes was spoken while it wrote.
   */
  reply = async (text: string, rest = "") => {
    if (!this.conversation) return;
    if (!text.trim() && !this.speaksEarly && !this.interrupted) {
      this.settle();
      return;
    }
    this.pending = false;
    if (this.state.phase === "sending") {
      this.earlyReply = text;
      return;
    }
    if (this.state.phase === "paused") return;
    if (this.interrupted) {
      this.interrupted = false;
      this.rearm(this.generation);
      return;
    }
    if (this.speaksEarly) {
      this.speaksEarly = false;
      this.set({ notice: null });
      if (rest) this.adapter.addSpeech?.(rest);
      this.adapter.finishSpeech?.();
      return;
    }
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
  private play = async (text: string, speak = this.adapter.play, notice: string | null = null) => {
    if (!this.adapter.valid() || !["idle", "sent", "error"].includes(this.state.phase)) return;
    const gen = ++this.generation;
    this.controller?.abort();
    this.controller = new AbortController();
    this.adapter.stopPlayback();
    this.set({ phase: "playing", error: null, notice });
    try {
      const result = await speak(text, this.controller.signal);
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
