import type { PlaybackAdapter, PlaybackStatus } from "./voicePlayback";

const scenario = new URLSearchParams(globalThis.location?.search ?? "").get("scenario");

// The browser preview has no native audio resources. Its typed-audio and gateway scenarios
// provide a deterministic adapter so the real watcher and owner can be exercised.
export function nativeVoicePlayback(
  _synthesize: (text: string, signal: AbortSignal) => Promise<{ mime: string; base64: string }>,
  valid: () => boolean,
  onStarted?: () => void,
): PlaybackAdapter {
  return {
    acquire: async (text) => {
      if (scenario !== "typed-audio" && scenario !== "gateway")
        throw new Error("Audio is unavailable in the browser preview");
      globalThis.dispatchEvent(new CustomEvent("hermes-fixture-spoken", { detail: text }));

      // Deliberately allow a late resolve after cancellation to exercise generation fencing.
      await new Promise<void>((resolve, reject) => {
        const control = (event: Event) => {
          const action = (event as CustomEvent<string>).detail;
          if (action !== "ready" && action !== "fail") return;
          globalThis.removeEventListener("hermes-fixture-audio", control);
          action === "ready" ? resolve() : reject(new Error("Synthetic audio failure"));
        };
        globalThis.addEventListener("hermes-fixture-audio", control);
      });
      let listener: ((status: PlaybackStatus) => void) | undefined;
      let released = false;
      const status = (playing: boolean, finished = false) =>
        listener?.({ position: 0, duration: 30, playing, buffering: false, finished });
      const control = (event: Event) => {
        if ((event as CustomEvent<string>).detail === "finish") status(false, true);
      };
      globalThis.addEventListener("hermes-fixture-audio", control);
      return {
        play: () => {
          if (!released && valid()) {
            onStarted?.();
            status(true);
          }
        },
        pause: () => status(false),
        seek: async () => {},
        rate: () => {},
        release: () => {
          released = true;
          globalThis.removeEventListener("hermes-fixture-audio", control);
        },
        subscribe: (fn) => {
          listener = fn;
          return () => {
            listener = undefined;
          };
        },
      };
    },
  };
}
