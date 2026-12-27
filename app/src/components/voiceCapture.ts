import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { File } from "expo-file-system";
import type { MeterSnapshot } from "./voiceMeterBridge";
import type { voiceAudioMode } from "./voiceAudioMode";

/** The microphone of a hands-free conversation. */
export type VoiceRecorder = {
  readonly isRecording: boolean;
  /** Where the last recording is. */
  readonly uri: string | null;
  prepareToRecordAsync: () => Promise<void>;
  record: (options: { forDuration: number }) => void;
  stop: () => Promise<void>;
};

export function useVoiceRecorder(): [VoiceRecorder, MeterSnapshot] {
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 32000,
    isMeteringEnabled: true,
  });
  return [recorder, useAudioRecorderState(recorder, 100)];
}

export const mayRecord = async () => (await requestRecordingPermissionsAsync()).granted;

export const setVoiceAudioMode = (mode: ReturnType<typeof voiceAudioMode>): Promise<void> =>
  setAudioModeAsync(mode);

/** The recording as base64. Fails when it is empty or too large to send. */
export async function readRecording(uri: string): Promise<string> {
  const file = new File(uri);
  if (!file.exists || file.size < 128 || file.size > 5 * 1024 * 1024) throw new Error();
  return file.base64();
}

export function removeRecording(uri: string | null | undefined) {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The sweep of temporary files gets it later.
  }
}
