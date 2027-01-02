import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { actionHaptic } from "./haptics";
import { appManager } from "../state";
import { colors } from "../theme";
import { describeError } from "./describeError";

interface DisplayStatusSnapshot {
  running: boolean;
  geometry?: string;
  browser?: string | null;
  leaseHolder?: "agent" | "human";
}

interface DisplayThumbnailPayload {
  data_url?: string | null;
  suppressed?: string | null;
}

const AUTO_REFRESH_MS = 3000;

function isUnsupportedRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === -32601) return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /method not found|-32601/i.test(message);
}

function parseDisplayStatus(raw: unknown): DisplayStatusSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.running !== true) return null;
  const geometry =
    typeof row.geometry === "string" && row.geometry.trim() ? row.geometry.trim() : undefined;
  const browser = typeof row.browser === "string" && row.browser.trim() ? row.browser.trim() : null;
  const lease =
    row.lease && typeof row.lease === "object" && !Array.isArray(row.lease)
      ? (row.lease as Record<string, unknown>)
      : null;
  const leaseHolder =
    lease?.holder === "human" ? "human" : lease?.holder === "agent" ? "agent" : undefined;
  return {
    running: true,
    geometry,
    browser,
    leaseHolder,
  };
}

export function DisplayPeekCard({
  sessionId,
  endpointEpoch,
  active,
}: {
  sessionId: string;
  endpointEpoch: number;
  active: boolean;
}) {
  const [status, setStatus] = useState<DisplayStatusSnapshot | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [suppressedReason, setSuppressedReason] = useState<string | null>(null);
  const [loadingThumb, setLoadingThumb] = useState(false);
  const [thumbError, setThumbError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const sessionRef = useRef(sessionId);
  const epochRef = useRef(endpointEpoch);
  const activeRef = useRef(active);
  const thumbFlightRef = useRef<object | null>(null);

  sessionRef.current = sessionId;
  epochRef.current = endpointEpoch;
  activeRef.current = active;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Probe display.status fenced by sessionId, endpointEpoch, and active state
  useEffect(() => {
    thumbFlightRef.current = null;
    setStatus(null);
    setExpanded(false);
    setAutoRefresh(false);
    setThumbnailUrl(null);
    setSuppressedReason(null);
    setThumbError(null);
    setLoadingThumb(false);

    const trimmedSid = sessionId.trim();
    if (!active || !trimmedSid || trimmedSid.startsWith("creating:")) {
      return;
    }

    let cancelled = false;
    const probeEpoch = endpointEpoch;
    const probeSid = sessionId;

    void (async () => {
      if (appManager.getEndpointEpoch() !== probeEpoch) return;
      try {
        const res = await appManager.request<unknown>("display.status", {});
        if (
          cancelled ||
          !mountedRef.current ||
          sessionRef.current !== probeSid ||
          epochRef.current !== probeEpoch ||
          !activeRef.current ||
          appManager.getEndpointEpoch() !== probeEpoch
        ) {
          return;
        }
        setStatus(parseDisplayStatus(res));
      } catch (err) {
        if (
          cancelled ||
          !mountedRef.current ||
          sessionRef.current !== probeSid ||
          epochRef.current !== probeEpoch
        ) {
          return;
        }
        if (isUnsupportedRpcError(err)) {
          setStatus(null);
          return;
        }
        setStatus(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [active, sessionId, endpointEpoch]);

  const fetchThumbnail = useCallback(async () => {
    if (thumbFlightRef.current) return;
    const reqEpoch = epochRef.current;
    const reqSid = sessionRef.current;
    if (!activeRef.current || appManager.getEndpointEpoch() !== reqEpoch) return;

    const flight = {};
    thumbFlightRef.current = flight;
    setLoadingThumb(true);
    setThumbError(null);

    try {
      const res = await appManager.request<DisplayThumbnailPayload>("display.thumbnail", {});
      if (
        !mountedRef.current ||
        thumbFlightRef.current !== flight ||
        sessionRef.current !== reqSid ||
        epochRef.current !== reqEpoch ||
        !activeRef.current ||
        appManager.getEndpointEpoch() !== reqEpoch
      ) {
        return;
      }
      const dataUrl =
        typeof res?.data_url === "string" && res.data_url.length > 0 ? res.data_url : null;
      const suppressed =
        typeof res?.suppressed === "string" && res.suppressed.trim().length > 0
          ? res.suppressed.trim()
          : null;
      setThumbnailUrl(dataUrl);
      setSuppressedReason(suppressed);
      setThumbError(null);
    } catch (err) {
      if (
        !mountedRef.current ||
        thumbFlightRef.current !== flight ||
        sessionRef.current !== reqSid ||
        epochRef.current !== reqEpoch ||
        !activeRef.current ||
        appManager.getEndpointEpoch() !== reqEpoch
      ) {
        return;
      }
      if (isUnsupportedRpcError(err)) {
        setStatus(null);
        setExpanded(false);
        setAutoRefresh(false);
        return;
      }
      const msg = describeError(err, "Could not capture preview");
      setThumbError(msg);
    } finally {
      if (thumbFlightRef.current === flight) {
        thumbFlightRef.current = null;
        if (mountedRef.current && sessionRef.current === reqSid && epochRef.current === reqEpoch) {
          setLoadingThumb(false);
        }
      }
    }
  }, []);

  // Fetch initial frame when expanded
  useEffect(() => {
    if (!expanded || !active || !status?.running) return;
    void fetchThumbnail();
  }, [expanded, active, status?.running, sessionId, endpointEpoch, fetchThumbnail]);

  // Opt-in 3s auto-refresh interval; cleans up on collapse, unmount, or epoch/session change
  useEffect(() => {
    if (!expanded || !autoRefresh || !active || !status?.running) return;
    const timer = setInterval(() => {
      void fetchThumbnail();
    }, AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [expanded, autoRefresh, active, status?.running, sessionId, endpointEpoch, fetchThumbnail]);

  if (!active || !status?.running) {
    return null;
  }

  const subtitle = [
    status.browser ?? "Desktop",
    status.geometry,
    status.leaseHolder === "human" ? "Human control" : undefined,
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          expanded ? "Collapse Peek Desktop / Browser" : "Expand Peek Desktop / Browser"
        }
        accessibilityState={{ expanded }}
        onPress={() => {
          actionHaptic();
          setExpanded((prev) => {
            const next = !prev;
            if (!next) setAutoRefresh(false);
            return next;
          });
        }}
        style={({ pressed }) => [styles.headerRow, pressed && styles.pressed]}
      >
        <View style={styles.iconTile}>
          <Ionicons name="desktop-outline" size={16} color={colors.accent} />
        </View>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Peek Desktop / Browser</Text>
          {subtitle.length > 0 && (
            <Text style={styles.subtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          )}
        </View>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
      </Pressable>

      {expanded && (
        <View style={styles.body}>
          <View style={styles.previewBox}>
            {thumbnailUrl ? (
              <Image
                source={{ uri: thumbnailUrl }}
                style={styles.previewImage}
                resizeMode="contain"
                accessibilityLabel="Live desktop or browser preview"
              />
            ) : loadingThumb ? (
              <View style={styles.placeholder}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={styles.placeholderText}>Capturing screen...</Text>
              </View>
            ) : suppressedReason ? (
              <View style={styles.placeholder}>
                <Ionicons name="eye-off-outline" size={20} color={colors.warning} />
                <Text style={styles.warningText}>Preview paused ({suppressedReason})</Text>
              </View>
            ) : thumbError ? (
              <View style={styles.placeholder}>
                <Ionicons name="alert-circle-outline" size={20} color={colors.danger} />
                <Text style={styles.errorText}>{thumbError}</Text>
              </View>
            ) : (
              <View style={styles.placeholder}>
                <Ionicons name="image-outline" size={20} color={colors.muted} />
                <Text style={styles.placeholderText}>No frame available</Text>
              </View>
            )}
          </View>

          <View style={styles.controlsRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh desktop preview"
              accessibilityState={{ disabled: loadingThumb }}
              disabled={loadingThumb}
              onPress={() => {
                actionHaptic();
                void fetchThumbnail();
              }}
              style={({ pressed }) => [
                styles.controlBtn,
                loadingThumb && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {loadingThumb ? (
                <ActivityIndicator size="small" color={colors.accent} />
              ) : (
                <Ionicons name="refresh-outline" size={15} color={colors.accent} />
              )}
              <Text style={styles.controlLabel}>Refresh</Text>
            </Pressable>

            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="Auto-refresh preview every 3 seconds"
              accessibilityState={{ checked: autoRefresh }}
              onPress={() => {
                actionHaptic();
                setAutoRefresh((prev) => !prev);
              }}
              style={({ pressed }) => [
                styles.controlBtn,
                autoRefresh && styles.controlBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name={autoRefresh ? "sync" : "sync-outline"}
                size={15}
                color={autoRefresh ? colors.accent : colors.muted}
              />
              <Text
                style={[
                  styles.controlLabel,
                  autoRefresh ? styles.controlLabelActive : styles.controlLabelMuted,
                ]}
              >
                Auto 3s {autoRefresh ? "On" : "Off"}
              </Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    overflow: "hidden",
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  iconTile: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: colors.accentSurface,
    alignItems: "center",
    justifyContent: "center",
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  title: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "700",
  },
  subtitle: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: "500",
  },
  body: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: 10,
  },
  previewBox: {
    width: "100%",
    aspectRatio: 16 / 9,
    maxHeight: 220,
    backgroundColor: colors.bg,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  previewImage: {
    width: "100%",
    height: "100%",
  },
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 16,
  },
  placeholderText: {
    color: colors.muted,
    fontSize: 12,
    textAlign: "center",
  },
  warningText: {
    color: colors.warning,
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  errorText: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  controlBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  controlBtnActive: {
    backgroundColor: colors.accentSurface,
    borderColor: colors.accent,
  },
  controlLabel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: "700",
  },
  controlLabelActive: {
    color: colors.accent,
  },
  controlLabelMuted: {
    color: colors.muted,
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.72,
  },
});
