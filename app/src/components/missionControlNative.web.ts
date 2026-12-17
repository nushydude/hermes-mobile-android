import type {
  MissionControlClearOptions,
  MissionControlNativeBridge,
  MissionControlSnapshotPayload,
} from "./missionControlNative";

export type {
  MissionControlClearOptions,
  MissionControlNativeBridge,
  MissionControlSnapshotPayload,
} from "./missionControlNative";

export const missionControlNative: MissionControlNativeBridge = {
  available: false,
  async updateSnapshot(_payload: MissionControlSnapshotPayload): Promise<void> {},
  async clearSnapshot(_options?: MissionControlClearOptions): Promise<void> {},
};
