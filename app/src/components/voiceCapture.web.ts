import { useEffect, useState } from "react";
import type { VoiceRecorder } from "./voiceCapture";
import type { MeterSnapshot } from "./voiceMeterBridge";

export type { VoiceRecorder };

/**
 * The microphone of the browser preview. A browser test sets it with a `hermes-fixture-microphone`
 * event: whether the app may record, how loud it is, and the words that Hermes would hear. Null
 * words stand for a recording that cannot be read.
 */
const microphone = { allowed: true, level: -60, words: "" as string | null };
globalThis.addEventListener?.("hermes-fixture-microphone", (event) =>
  Object.assign(microphone, (event as CustomEvent).detail),
);

let started: number | null = null;
const recorder: VoiceRecorder = {
  get isRecording() {
    return started !== null;
  },
  uri: "preview:recording",
  prepareToRecordAsync: async () => {},
  record: () => {
    started = performance.now();
  },
  stop: async () => {
    started = null;
  },
};
const measure = (): MeterSnapshot => ({
  isRecording: started !== null,
  durationMillis: started === null ? 0 : performance.now() - started,
  metering: microphone.level,
});

export function useVoiceRecorder(): [VoiceRecorder, MeterSnapshot] {
  const [snapshot, setSnapshot] = useState(measure);
  useEffect(() => {
    const timer = setInterval(() => setSnapshot(measure()), 100);
    return () => clearInterval(timer);
  }, []);
  return [recorder, snapshot];
}
export const mayRecord = async () => microphone.allowed;
export const setVoiceAudioMode = async (_mode: object) => {};
/** The preview's Hermes reads the words back from this. */
export async function readRecording(_uri: string): Promise<string> {
  if (microphone.words === null) throw new Error();
  return btoa(String.fromCharCode(...new TextEncoder().encode(microphone.words)));
}
export const removeRecording = (_uri: string | null | undefined) => {};
