import { AppState } from "react-native";
import { activeExperimentIds, buildId, buildVersionCode } from "../buildVersion";
import { placeVisitsNative } from "../components/placeVisitsNative";
import { mobileTelemetry } from "./mobileTelemetry";

let configured = false;

export function ensureMobileTelemetryConfigured(): void {
  if (configured) return;
  configured = true;
  mobileTelemetry.configure({
    buildMeta: { buildId, versionCode: buildVersionCode, experimentIds: activeExperimentIds },
    sink: {
      enqueueEvents: async (json) => (await placeVisitsNative?.enqueueMobileTelemetry?.(json)) ?? 0,
      enqueueFriction: async (json) =>
        (await placeVisitsNative?.enqueueMobileFriction?.(json)) ?? false,
    },
    statusLoader: async () => (await placeVisitsNative?.mobileTelemetryStatus?.()) ?? null,
  });
}

export function watchMobileTelemetry(): () => void {
  ensureMobileTelemetryConfigured();
  void mobileTelemetry.syncFromNative();
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "background" || state === "inactive") {
      void mobileTelemetry.flush();
    } else if (state === "active") {
      void mobileTelemetry.syncFromNative();
    }
  });
  return () => sub.remove();
}
