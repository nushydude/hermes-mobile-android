export type MissionControlSnapshotPayload = {
  runningCount: number;
  attentionCount: number;
  subagentCount: number;
  processCount: number;
  delegationPaused: boolean;
  connection: string;
  headline: string;
  updatedAtMs?: number;
  showTitles?: boolean;
  snapshotEpoch?: number;
  origin?: string;
};

export type MissionControlClearOptions = {
  snapshotEpoch?: number;
  origin?: string;
};

type HermesMissionControlModule = {
  updateSnapshot(payload: MissionControlSnapshotPayload): Promise<void>;
  clearSnapshot(options?: MissionControlClearOptions): Promise<void>;
};

export type MissionControlNativeBridge = {
  readonly available: boolean;
  updateSnapshot(payload: MissionControlSnapshotPayload): Promise<void>;
  clearSnapshot(options?: MissionControlClearOptions): Promise<void>;
};

let cachedModule: HermesMissionControlModule | null | undefined;

function loadNativeModule(): HermesMissionControlModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    // Lazily require expo-modules-core so this module degrades gracefully in Vitest or older dev builds.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require("expo-modules-core") as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    const mod =
      core.requireOptionalNativeModule?.<HermesMissionControlModule>("HermesMissionControl");
    cachedModule =
      mod && typeof mod.updateSnapshot === "function" && typeof mod.clearSnapshot === "function"
        ? mod
        : null;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export const missionControlNative: MissionControlNativeBridge = {
  get available(): boolean {
    return loadNativeModule() !== null;
  },
  async updateSnapshot(payload: MissionControlSnapshotPayload): Promise<void> {
    const mod = loadNativeModule();
    if (!mod) return;
    try {
      await mod.updateSnapshot(payload);
    } catch {
      // Degrade gracefully when the native mission-control module is unlinked or rejects.
    }
  },
  async clearSnapshot(options?: MissionControlClearOptions): Promise<void> {
    const mod = loadNativeModule();
    if (!mod) return;
    try {
      if (options !== undefined) {
        await mod.clearSnapshot(options);
      } else {
        await mod.clearSnapshot();
      }
    } catch {
      // Degrade gracefully when the native mission-control module is unlinked or rejects.
    }
  },
};
