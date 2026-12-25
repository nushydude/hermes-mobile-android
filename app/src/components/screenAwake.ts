import { useEffect } from "react";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import type { SpeechPhase } from "./voicePlayback";
import type { VoicePhase } from "./voiceController";

/** Whether voice works without a touch, so that the screen would turn off and stop it. */
export function voiceNeedsScreen(voice: VoicePhase, speech: SpeechPhase, handsFree: boolean) {
  if (voice === "playing") return speech !== "paused";
  // Outside a hands-free conversation the sheet only reads one reply.
  return (
    handsFree &&
    ["permission", "recording", "transcribing", "sending", "sent", "cooldown"].includes(voice)
  );
}

const TAG = "hermes voice";
const holds = new Set<object>();
let held = false;
let last: Promise<void> = Promise.resolve();
/** One step at a time, because a release can come while Android still turns the lock on. */
function update() {
  last = last
    .then(async () => {
      const wanted = holds.size > 0;
      if (wanted === held) return;
      held = wanted;
      // The module can remember the lock of a screen that is gone, and would then ignore this one.
      await deactivateKeepAwake(TAG).catch(() => {});
      if (wanted) await activateKeepAwakeAsync(TAG);
    })
    .catch(() => {
      held = false;
    });
}
/** Returns a function that lets the screen turn off again, once nothing else needs it. */
export function keepScreenOn(): () => void {
  const hold = {};
  holds.add(hold);
  update();
  return () => {
    holds.delete(hold);
    update();
  };
}
export function useScreenOn(on: boolean) {
  useEffect(() => (on ? keepScreenOn() : undefined), [on]);
}
