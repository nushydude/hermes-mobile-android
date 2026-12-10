import type {
  MissionControlNativeBridge,
  MissionControlSnapshotPayload,
} from "./missionControlNative";

export type {
  MissionControlNativeBridge,
  MissionControlSnapshotPayload,
} from "./missionControlNative";

export const missionControlNative: MissionControlNativeBridge = {
  available: false,
  async updateSnapshot(_payload: MissionControlSnapshotPayload): Promise<void> {},
  async clearSnapshot(): Promise<void> {},
};
