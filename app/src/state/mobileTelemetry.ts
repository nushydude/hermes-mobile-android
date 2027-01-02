export type MobileBuildMeta = {
  buildId: string;
  versionCode: number;
  experimentIds: readonly string[];
};

export type MobileTelemetryStatus = {
  enabled: boolean;
  paired: boolean;
  reason: string | null;
  pendingEvents: number;
  pendingFriction: number;
  lastUploadAt: number | null;
};

export type MobileScreenId =
  | "setup"
  | "home"
  | "chat"
  | "ops"
  | "settings"
  | "voice"
  | "attention_inbox"
  | "context_xray"
  | "changes"
  | "briefing"
  | "delivery"
  | "incoming_share"
  | "destination_share"
  | "model_picker"
  | "reasoning_picker"
  | "command_browser"
  | "saved_prompts"
  | "archived_chats"
  | "place_visits"
  | "erase_gateway";

export type MobileEventKind =
  | "session_start"
  | "screen_view"
  | "screen_dwell"
  | "screen_transition"
  | "sheet_open"
  | "sheet_action"
  | "sheet_abort"
  | "feature_use"
  | "timing"
  | "render_burst"
  | "frustration"
  | "error";

export type MobileTimingStage =
  | "cache_restore_ms"
  | "connect_ready_ms"
  | "session_open_ms"
  | "persist_ms"
  | "submit_to_delta_ms"
  | "reply_complete_ms"
  | "voice_stt_ms"
  | "voice_tts_ms"
  | "voice_playback_ms";

export type MobileFrustrationSubkind =
  | "rage_tap"
  | "quick_bounce"
  | "pogo_stick"
  | "sheet_abort"
  | "send_retry"
  | "upload_retry"
  | "voice_abort"
  | "reconnect_loop"
  | "approval_race";

export type MobileErrorCode =
  | "render_boundary"
  | "ws_disconnect"
  | "ws_auth_401"
  | "ws_403"
  | "send_failed"
  | "upload_failed"
  | "share_failed"
  | "voice_failed"
  | "storage_error"
  | "sync_failed"
  | "unknown";

export type MobileFrictionCategory =
  "slow" | "too_many_taps" | "confusing" | "broken" | "clutter" | "voice" | "other";

export type MobileTelemetryEventPayload = {
  id: string;
  occurredAt: string;
  sessionSeq: string;
  buildId: string;
  versionCode: number;
  experimentIds: string[];
  kind: MobileEventKind;
  screenId?: MobileScreenId;
  targetScreenId?: MobileScreenId;
  featureId?: string;
  subkind?: MobileTimingStage | MobileFrustrationSubkind | "ok" | "aborted" | "error";
  errorCode?: MobileErrorCode;
  durationMs?: number;
  valueNum?: number;
  count?: number;
};

export type MobileFrictionContextEvent = {
  kind: MobileEventKind;
  screenId?: MobileScreenId;
  targetScreenId?: MobileScreenId;
  featureId?: string;
  subkind?: MobileTimingStage | MobileFrustrationSubkind | "ok" | "aborted" | "error";
  errorCode?: MobileErrorCode;
  durationMs?: number;
  offsetMs: number;
};

export const MOBILE_MAX_FRICTION_NOTE_LENGTH = 400;
const SAFE_FEATURE_ID_RE = /^[a-z0-9._-]{1,64}$/;
const MAX_PENDING_JS = 25;
const FLUSH_INTERVAL_MS = 15_000;
const RING_WINDOW_MS = 30_000;
const RING_MAX = 20;

function makeId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type RingEntry = { at: number; event: Omit<MobileFrictionContextEvent, "offsetMs"> };
type SheetState = { openedAt: number; acted: boolean };

export type TelemetrySink = {
  enqueueEvents(eventsJson: string): Promise<number>;
  enqueueFriction(noteJson: string): Promise<boolean>;
};

const noopSink: TelemetrySink = {
  enqueueEvents: async () => 0,
  enqueueFriction: async () => false,
};

const defaultBuildMeta: MobileBuildMeta = {
  buildId: "dev",
  versionCode: 1,
  experimentIds: [],
};

/**
 * Opt-in, zero-PII Hermes Mobile UX telemetry recorder (ADR 0017).
 * Never accepts message text, session IDs, prompts, titles, or gateway URLs.
 * Kept free of react-native / native imports so host unit tests run directly.
 */
export class MobileTelemetryRecorder {
  private enabled = false;
  private sessionSeq = `m-${makeId().slice(0, 12)}`;
  private pending: MobileTelemetryEventPayload[] = [];
  private ring: RingEntry[] = [];
  private currentScreen: MobileScreenId | null = null;
  private screenEnteredAt = 0;
  private previousScreen: { id: MobileScreenId; at: number } | null = null;
  private openSheets = new Map<MobileScreenId, SheetState>();
  private tapHistory = new Map<string, number[]>();
  private listeners = new Set<() => void>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private frictionRequestListeners = new Set<(screenId: MobileScreenId) => void>();
  private sink: TelemetrySink;
  private buildMeta: MobileBuildMeta = defaultBuildMeta;
  private statusLoader: (() => Promise<MobileTelemetryStatus | null>) | null = null;

  constructor(
    private readonly clock: () => number = () => Date.now(),
    sink: TelemetrySink = noopSink,
  ) {
    this.sink = sink;
  }

  configure(options: {
    sink?: TelemetrySink;
    buildMeta?: MobileBuildMeta;
    statusLoader?: () => Promise<MobileTelemetryStatus | null>;
  }) {
    if (options.sink) this.sink = options.sink;
    if (options.buildMeta) this.buildMeta = options.buildMeta;
    if (options.statusLoader) this.statusLoader = options.statusLoader;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getCurrentScreen(): MobileScreenId {
    return this.currentScreen ?? "home";
  }

  getBreadcrumbCount(): number {
    this.pruneRing(this.clock());
    return this.ring.length;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onFrictionRequested(listener: (screenId: MobileScreenId) => void): () => void {
    this.frictionRequestListeners.add(listener);
    return () => {
      this.frictionRequestListeners.delete(listener);
    };
  }

  requestFrictionSheet(screenId?: MobileScreenId) {
    if (!this.enabled) return;
    const target = screenId ?? this.getCurrentScreen();
    this.frictionRequestListeners.forEach((l) => l(target));
  }

  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.pending = [];
      this.ring = [];
      this.openSheets.clear();
      this.tapHistory.clear();
      if (this.flushTimer) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
    } else {
      this.sessionSeq = `m-${makeId().slice(0, 12)}`;
      this.emit({ kind: "session_start", screenId: this.currentScreen ?? "home" });
    }
    this.listeners.forEach((l) => l());
  }

  async syncFromNative(): Promise<MobileTelemetryStatus | null> {
    if (!this.statusLoader) return null;
    try {
      const status = await this.statusLoader();
      if (status) this.setEnabled(status.enabled);
      return status;
    } catch {
      return null;
    }
  }

  private pruneRing(now: number) {
    const cutoff = now - RING_WINDOW_MS;
    while (this.ring.length > 0 && this.ring[0]!.at < cutoff) this.ring.shift();
    if (this.ring.length > RING_MAX) this.ring.splice(0, this.ring.length - RING_MAX);
  }

  private emit(
    partial: Omit<
      MobileTelemetryEventPayload,
      "id" | "occurredAt" | "sessionSeq" | "buildId" | "versionCode" | "experimentIds"
    >,
  ) {
    if (!this.enabled) return;
    const now = this.clock();
    const payload: MobileTelemetryEventPayload = {
      id: makeId(),
      occurredAt: new Date(now).toISOString(),
      sessionSeq: this.sessionSeq,
      buildId: this.buildMeta.buildId,
      versionCode: this.buildMeta.versionCode,
      experimentIds: [...this.buildMeta.experimentIds],
      ...partial,
    };
    this.pending.push(payload);
    this.ring.push({
      at: now,
      event: {
        kind: payload.kind,
        ...(payload.screenId ? { screenId: payload.screenId } : {}),
        ...(payload.targetScreenId ? { targetScreenId: payload.targetScreenId } : {}),
        ...(payload.featureId ? { featureId: payload.featureId } : {}),
        ...(payload.subkind ? { subkind: payload.subkind } : {}),
        ...(payload.errorCode ? { errorCode: payload.errorCode } : {}),
        ...(payload.durationMs !== undefined ? { durationMs: payload.durationMs } : {}),
      },
    });
    this.pruneRing(now);
    if (this.pending.length >= MAX_PENDING_JS) {
      void this.flush();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, FLUSH_INTERVAL_MS);
    }
  }

  trackScreen(screenId: MobileScreenId) {
    const now = this.clock();
    if (this.currentScreen === screenId) return;
    if (this.currentScreen !== null) {
      const dwellMs = Math.max(0, Math.round(now - this.screenEnteredAt));
      this.emit({ kind: "screen_dwell", screenId: this.currentScreen, durationMs: dwellMs });
      this.emit({
        kind: "screen_transition",
        screenId: this.currentScreen,
        targetScreenId: screenId,
      });
      if (dwellMs < 3_000) {
        this.emit({
          kind: "frustration",
          screenId: this.currentScreen,
          subkind: "quick_bounce",
          durationMs: dwellMs,
        });
      }
      if (
        this.previousScreen &&
        this.previousScreen.id === screenId &&
        now - this.previousScreen.at < 10_000
      ) {
        this.emit({
          kind: "frustration",
          screenId,
          subkind: "pogo_stick",
          durationMs: Math.round(now - this.previousScreen.at),
        });
      }
      this.previousScreen = { id: this.currentScreen, at: this.screenEnteredAt };
    }
    this.currentScreen = screenId;
    this.screenEnteredAt = now;
    this.emit({ kind: "screen_view", screenId });
  }

  trackSheetOpen(sheetId: MobileScreenId) {
    this.openSheets.set(sheetId, { openedAt: this.clock(), acted: false });
    this.emit({ kind: "sheet_open", screenId: sheetId });
  }

  trackSheetAction(sheetId: MobileScreenId, featureId?: string) {
    const state = this.openSheets.get(sheetId);
    const durationMs = state ? Math.max(0, Math.round(this.clock() - state.openedAt)) : undefined;
    if (state) state.acted = true;
    const safeFeature = featureId && SAFE_FEATURE_ID_RE.test(featureId) ? featureId : undefined;
    this.emit({
      kind: "sheet_action",
      screenId: sheetId,
      ...(safeFeature ? { featureId: safeFeature } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      subkind: "ok",
    });
  }

  trackSheetClose(sheetId: MobileScreenId) {
    const state = this.openSheets.get(sheetId);
    this.openSheets.delete(sheetId);
    if (!state || state.acted) return;
    const durationMs = Math.max(0, Math.round(this.clock() - state.openedAt));
    this.emit({ kind: "sheet_abort", screenId: sheetId, durationMs, subkind: "aborted" });
  }

  trackFeature(featureId: string, screenId?: MobileScreenId) {
    if (!SAFE_FEATURE_ID_RE.test(featureId)) return;
    this.emit({
      kind: "feature_use",
      featureId,
      screenId: screenId ?? this.getCurrentScreen(),
    });
  }

  trackTap(targetKey: string, screenId?: MobileScreenId) {
    if (!this.enabled) return;
    const now = this.clock();
    const list = (this.tapHistory.get(targetKey) ?? []).filter((t) => now - t < 1_500);
    list.push(now);
    this.tapHistory.set(targetKey, list);
    if (list.length >= 3) {
      this.tapHistory.delete(targetKey);
      this.emit({
        kind: "frustration",
        screenId: screenId ?? this.getCurrentScreen(),
        subkind: "rage_tap",
      });
    }
  }

  trackTiming(stage: MobileTimingStage, durationMs: number, screenId?: MobileScreenId) {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    this.emit({
      kind: "timing",
      screenId: screenId ?? this.getCurrentScreen(),
      subkind: stage,
      durationMs: Math.round(durationMs),
    });
  }

  trackFrustration(subkind: MobileFrustrationSubkind, screenId?: MobileScreenId) {
    this.emit({
      kind: "frustration",
      screenId: screenId ?? this.getCurrentScreen(),
      subkind,
    });
  }

  trackError(errorCode: MobileErrorCode, screenId?: MobileScreenId) {
    this.emit({
      kind: "error",
      screenId: screenId ?? this.getCurrentScreen(),
      errorCode,
    });
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.enabled || this.pending.length === 0) return;
    const batch = this.pending.splice(0, 64);
    try {
      await this.sink.enqueueEvents(JSON.stringify(batch));
    } catch {
      // Drop silently rather than leaking telemetry errors into user chat flows.
    }
  }

  async submitFrictionNote(input: {
    screenId: MobileScreenId;
    category: MobileFrictionCategory;
    note: string;
  }): Promise<boolean> {
    if (!this.enabled) return false;
    const trimmed = input.note.trim().slice(0, MOBILE_MAX_FRICTION_NOTE_LENGTH);
    if (!trimmed) return false;
    const now = this.clock();
    this.pruneRing(now);
    const recentEvents: MobileFrictionContextEvent[] = this.ring.map((entry) => ({
      ...entry.event,
      offsetMs: Math.max(0, Math.min(120_000, Math.round(now - entry.at))),
    }));
    const payload = {
      id: makeId(),
      createdAt: new Date(now).toISOString(),
      buildId: this.buildMeta.buildId,
      versionCode: this.buildMeta.versionCode,
      experimentIds: [...this.buildMeta.experimentIds],
      screenId: input.screenId,
      category: input.category,
      note: trimmed,
      recentEvents,
    };
    return this.sink.enqueueFriction(JSON.stringify(payload));
  }
}

export const mobileTelemetry = new MobileTelemetryRecorder();
