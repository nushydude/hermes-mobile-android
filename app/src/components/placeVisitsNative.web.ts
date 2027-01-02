import type {
  MobileTelemetryStatus,
  PlaceVisitsNativeModule,
  PlaceVisitsStatus,
  AutomaticReadingsStatus,
} from "./placeVisitsNative";
export type {
  MobileTelemetryStatus,
  StoppedRecording,
  PlaceKind,
  PlaceVisitSetting,
  PlaceVisitsNativeModule,
  PlaceVisitsStatus,
  AutomaticReadingsStatus,
} from "./placeVisitsNative";
const params = new URLSearchParams(globalThis.location?.search ?? "");
const recovery = params.get("recovery");
let status: PlaceVisitsStatus = {
  paired: true,
  origin: "Home Dashboard (preview)",
  foregroundGranted: recovery !== "permission",
  backgroundGranted: recovery !== "permission",
  places: [
    {
      id: "work",
      name: "Work",
      kind: "work",
      radius: 100,
      briefs: { arriving: false, leaving: false },
    },
  ],
  recording: true,
  reason: null,
  pendingCount: recovery === "sync" ? 2 : 0,
  lastSyncAt: null,
  recovery: recovery === "sync" ? "sync_rejected" : null,
};
let automatic: AutomaticReadingsStatus = {
  enabled: recovery !== "permission",
  reason:
    recovery === "connection"
      ? "automatic_connection_unavailable"
      : recovery === "tls"
        ? "automatic_tls_error"
        : recovery === "sync"
          ? "automatic_sync_rejected"
          : null,
  captureReason: recovery === "capture" ? "automatic_capture_unavailable" : null,
  pendingCount: recovery === "sync" || recovery === "tls" ? 3 : 0,
  lastCaptureAt: null,
  lastUploadAt: null,
  expiredCount: 0,
};
if (recovery === "pairing") {
  status = {
    ...status,
    paired: false,
    origin: null,
    places: [],
    recording: false,
    recovery: "pair_again",
  };
  automatic = { ...automatic, enabled: false, reason: "automatic_pair_again" };
}
const unavailable = async () => {
  throw new Error("Unavailable in the browser preview");
};
let mobileTelemetry: MobileTelemetryStatus = {
  enabled: false,
  paired: true,
  reason: null,
  pendingEvents: 0,
  pendingFriction: 0,
  lastUploadAt: null,
};
export const placeVisitsNative: PlaceVisitsNativeModule = {
  status: async () => ({ ...status }),
  automaticStatus: async () => ({ ...automatic }),
  stopped: async () => ({
    visits: status.recovery ?? status.reason,
    automatic: automatic.reason ?? automatic.captureReason ?? null,
  }),
  pair: unavailable,
  addCurrentPlace: unavailable,
  setRecording: async (recording) => {
    status = { ...status, recording };
  },
  retrySync: async () => {
    status = { ...status, pendingCount: 0, recovery: null };
  },
  removePlace: async (id) => {
    status = { ...status, places: status.places.filter((p) => p.id !== id) };
  },
  setBriefs: async (id, arriving, leaving) => {
    status = {
      ...status,
      places: status.places.map((p) => (p.id === id ? { ...p, briefs: { arriving, leaving } } : p)),
    };
  },
  openLocationSettings: async () => {
    status = { ...status, foregroundGranted: true, backgroundGranted: true };
    automatic = { ...automatic, reason: null };
  },
  requestForegroundPermission: async () => {
    status = { ...status, foregroundGranted: true };
  },
  requestBackgroundPermission: async () => {
    status = { ...status, backgroundGranted: true };
  },
  setAutomaticRecording: async (enabled) => {
    automatic = {
      ...automatic,
      enabled,
      reason: null,
      captureReason: null,
      pendingCount: enabled ? automatic.pendingCount : 0,
    };
  },
  retryAutomaticCapture: async () => {
    automatic = { ...automatic, captureReason: null };
  },
  retryAutomaticUpload: async () => {
    automatic = { ...automatic, reason: null, pendingCount: 0 };
  },
  mobileTelemetryStatus: async () => ({ ...mobileTelemetry }),
  setMobileTelemetryEnabled: async (enabled) => {
    mobileTelemetry = { ...mobileTelemetry, enabled, reason: null };
  },
  enqueueMobileTelemetry: async (eventsJson) => {
    if (!mobileTelemetry.enabled) return 0;
    const parsed = JSON.parse(eventsJson) as unknown[];
    const count = Array.isArray(parsed) ? parsed.length : 0;
    mobileTelemetry = { ...mobileTelemetry, pendingEvents: mobileTelemetry.pendingEvents + count };
    return count;
  },
  enqueueMobileFriction: async () => {
    if (!mobileTelemetry.enabled) return false;
    mobileTelemetry = { ...mobileTelemetry, pendingFriction: mobileTelemetry.pendingFriction + 1 };
    return true;
  },
  retryMobileTelemetryUpload: async () => {
    mobileTelemetry = {
      ...mobileTelemetry,
      pendingEvents: 0,
      pendingFriction: 0,
      lastUploadAt: Date.now(),
      reason: null,
    };
  },
  clearMobileTelemetry: async () => {
    mobileTelemetry = { ...mobileTelemetry, pendingEvents: 0, pendingFriction: 0, reason: null };
  },
};
