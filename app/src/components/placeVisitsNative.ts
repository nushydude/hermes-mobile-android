import { requireOptionalNativeModule } from "expo-modules-core";

export type PlaceKind = "work" | "other";

export type PlaceVisitSetting = {
  id: string;
  name: string;
  kind: PlaceKind;
  radius: number;
  /** When the owner wants a notification with how much waits for them. */
  briefs: { arriving: boolean; leaving: boolean };
};

export type PlaceVisitsStatus = {
  paired: boolean;
  origin: string | null;
  foregroundGranted: boolean;
  backgroundGranted: boolean;
  places: PlaceVisitSetting[];
  recording: boolean;
  reason: string | null;
  pendingCount: number;
  lastSyncAt: number | null;
  recovery: string | null;
};

export type AutomaticReadingsStatus = {
  enabled: boolean;
  reason: string | null;
  captureReason?: string | null;
  pendingCount: number;
  lastCaptureAt: number | null;
  lastUploadAt: number | null;
  expiredCount: number;
};

/** Why each kind of location recording has stopped by itself. Null while it works or is off. */
export type StoppedRecording = { visits: string | null; automatic: string | null };

export type MobileTelemetryStatus = {
  enabled: boolean;
  paired: boolean;
  reason: string | null;
  pendingEvents: number;
  pendingFriction: number;
  lastUploadAt: number | null;
};

export type PlaceVisitsNativeModule = {
  status(): Promise<PlaceVisitsStatus>;
  pair(origin: string, code: string): Promise<void>;
  addCurrentPlace(name: string, kind: PlaceKind): Promise<void>;
  setRecording(enabled: boolean): Promise<void>;
  retrySync(): Promise<void>;
  removePlace(id: string): Promise<void>;
  setBriefs(id: string, arriving: boolean, leaving: boolean): Promise<void>;
  openLocationSettings(): Promise<void>;
  requestForegroundPermission(): Promise<void>;
  requestBackgroundPermission(): Promise<void>;
  automaticStatus?(): Promise<AutomaticReadingsStatus>;
  setAutomaticRecording?(enabled: boolean): Promise<void>;
  retryAutomaticCapture?(): Promise<void>;
  retryAutomaticUpload?(): Promise<void>;
  resumeUploads?(): Promise<void>;
  stopped?(): Promise<StoppedRecording>;
  mobileTelemetryStatus?(): Promise<MobileTelemetryStatus>;
  setMobileTelemetryEnabled?(enabled: boolean): Promise<void>;
  enqueueMobileTelemetry?(eventsJson: string): Promise<number>;
  enqueueMobileFriction?(noteJson: string): Promise<boolean>;
  retryMobileTelemetryUpload?(): Promise<void>;
  clearMobileTelemetry?(): Promise<void>;
};

export const placeVisitsNative =
  requireOptionalNativeModule<PlaceVisitsNativeModule>("HermesPlaceVisits");
