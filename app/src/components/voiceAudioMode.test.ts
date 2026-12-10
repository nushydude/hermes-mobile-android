import { expect, it, vi } from "vitest";
import { queueVoiceAudioMode, voiceAudioMode } from "./voiceAudioMode";
it("serializes a cancelled playback mode before a newer capture mode", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>((r) => {
    resolve = r;
  });
  let valid = true;
  const set = vi
    .fn()
    .mockImplementationOnce(() => pending)
    .mockResolvedValue(undefined);
  const old = queueVoiceAudioMode(set, false, () => valid);
  await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
  valid = false;
  const next = queueVoiceAudioMode(set, true, () => true);
  expect(set).toHaveBeenCalledTimes(1);
  const rejected = expect(old).rejects.toThrow("Cancelled");
  resolve();
  await rejected;
  await next;
  expect(set.mock.calls.map((call) => call[0].allowsRecording)).toEqual([false, true]);
});

it("defaults shouldPlayInBackground to false and forwards explicit true", async () => {
  expect(voiceAudioMode(false)).toEqual({
    allowsRecording: false,
    shouldPlayInBackground: false,
    interruptionMode: "doNotMix",
  });
  expect(voiceAudioMode(false, true)).toEqual({
    allowsRecording: false,
    shouldPlayInBackground: true,
    interruptionMode: "doNotMix",
  });
  const set = vi.fn().mockResolvedValue(undefined);
  await queueVoiceAudioMode(set, false, () => true);
  await queueVoiceAudioMode(set, false, () => true, true);
  expect(set.mock.calls.map((call) => call[0].shouldPlayInBackground)).toEqual([false, true]);
});
