import { useCallback, useEffect, useRef, useState } from "react";
import { CameraView, useCameraPermissions } from "expo-camera";
import {
  Alert,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { setPlaceBriefingTriggers, usePlaceBriefingTriggers } from "../preferences";
import { readPlaceVisitsPairing, type PlaceVisitsPairing } from "../state/placeVisitsPairing";
import { colors } from "../theme";
import { Button, Card, ui } from "./UI";
import {
  placeVisitsNative,
  type AutomaticReadingsStatus,
  type PlaceKind,
  type PlaceVisitsNativeModule,
  type PlaceVisitsStatus,
} from "./placeVisitsNative";

// Browser previews exercise the same actions without native alert dialogs.
function confirmAction(
  title: string,
  message?: string,
  buttons?: Parameters<typeof Alert.alert>[2],
) {
  if (Platform.OS !== "web") return Alert.alert(title, message, buttons);
  if (globalThis.confirm([title, message].filter(Boolean).join("\n\n"))) {
    buttons?.findLast((button) => button.style !== "cancel")?.onPress?.();
  }
}

const explanations: Record<string, string> = {
  foreground_permission_required: "Allow precise location while using the app.",
  background_permission_required:
    "Choose Allow all the time to record visits when the app is closed.",
  location_disabled: "Turn on Android location services to record visits.",
  location_fix_unavailable:
    "A sufficiently accurate location is unavailable. Try again near the place.",
  geofence_unavailable: "Android geofencing is unavailable on this device.",
  overlapping_places: "That place is too close to another saved place.",
  place_limit: "You can monitor up to eight places.",
  queue_full: "Sync pending visits before adding another place.",
  work_exists: "Remove the saved Work place before adding a different one.",
  invalid_place: "Enter a place name between 1 and 40 characters.",
  activity_unavailable: "Open Hermes Mobile to change location permissions.",
  not_paired: "Pair with Home Dashboard first.",
  no_places: "Add a place before enabling recording.",
  dashboard_update_required: "Update Home Dashboard to use this feature.",
  automatic_readings_disabled: "Enable automatic location readings in Home Dashboard Settings.",
  automatic_capture_unavailable: "Automatic location recording is unavailable on this device.",
  automatic_connection_unavailable: "Connect to Home Dashboard over Tailscale, then try again.",
  automatic_tls_error:
    "The secure connection to Home Dashboard could not be verified. Check its certificate and address, then retry upload.",
  automatic_sync_rejected: "Home Dashboard could not accept the readings. Check its Settings.",
  automatic_pair_again: "Pair again in Home Dashboard Settings.",
  invalid_pairing: "Create a fresh pairing code in Home Dashboard Settings.",
  pairing_failed: "Check Tailscale, then create a fresh pairing code in Home Dashboard Settings.",
  pairing_rejected: "Create a fresh pairing code in Home Dashboard Settings.",
  pair_again: "Pair again in Home Dashboard Settings.",
  coverage_lost: "Some older visits could not sync. Home Dashboard may have a tracking gap.",
  sync_rejected:
    "Home Dashboard could not accept these visits. Open its Settings to check the connection.",
};

function explanation(code: string | null | undefined) {
  return code && Object.hasOwn(explanations, code) ? explanations[code] : null;
}

function failureMessage(error: unknown) {
  const value = error as { code?: string; message?: string } | null;
  return (
    explanation(value?.code) ??
    explanation(value?.message) ??
    "Check your settings or Tailscale connection, then try again."
  );
}

function syncText(status: PlaceVisitsStatus) {
  const synced =
    status.lastSyncAt === null
      ? "No visits synced yet"
      : `Last synced ${new Date(status.lastSyncAt).toLocaleString()}`;
  return status.pendingCount === 0 ? synced : `${status.pendingCount} pending · ${synced}`;
}

export function PlaceVisitsSettings() {
  return placeVisitsNative ? (
    <NativePlaceVisitsSettings native={placeVisitsNative} />
  ) : (
    <Text style={ui.muted}>Place visits require a compatible Android build.</Text>
  );
}

type ErrorSection = "places" | "automatic" | "dashboard";

function NativePlaceVisitsSettings({ native }: { native: PlaceVisitsNativeModule }) {
  const [status, setStatus] = useState<PlaceVisitsStatus | null>(null);
  const [automatic, setAutomatic] = useState<AutomaticReadingsStatus | null>(null);
  const [automaticStatusError, setAutomaticStatusError] = useState(false);
  const [error, setError] = useState<{ section: ErrorSection; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [pairing, setPairing] = useState<PlaceVisitsPairing | null>(null);
  const [editor, setEditor] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PlaceKind>("work");
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const placeBriefingTriggers = usePlaceBriefingTriggers();
  const active = useRef(false);
  const generation = useRef(0);
  const operation = useRef(false);
  const scanLocked = useRef(false);
  const automaticAvailable =
    typeof native.automaticStatus === "function" &&
    typeof native.setAutomaticRecording === "function" &&
    typeof native.retryAutomaticUpload === "function";

  const refresh = useCallback(async () => {
    const snapshot = ++generation.current;
    try {
      const next = await native.status();
      if (active.current && snapshot === generation.current) setStatus(next);
    } catch {
      if (active.current && snapshot === generation.current) {
        setError(
          (current) => current ?? { section: "places", message: "Could not check place visits." },
        );
      }
    }
    if (automaticAvailable) {
      try {
        const next = await native.automaticStatus!();
        if (active.current && snapshot === generation.current) {
          setAutomatic(next);
          setAutomaticStatusError(false);
        }
      } catch {
        if (active.current && snapshot === generation.current) {
          setAutomatic(null);
          setAutomaticStatusError(true);
        }
      }
    }
  }, [native, automaticAvailable]);

  useEffect(() => {
    active.current = true;
    void refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && !operation.current) void refresh();
    });
    const refreshOnFocus = () => {
      if (!operation.current) void refresh();
    };
    const focus = Platform.OS === "web" ? null : AppState.addEventListener("focus", refreshOnFocus);
    if (Platform.OS === "web") globalThis.addEventListener("focus", refreshOnFocus);
    return () => {
      active.current = false;
      generation.current++;
      subscription.remove();
      focus?.remove();
      if (Platform.OS === "web") globalThis.removeEventListener("focus", refreshOnFocus);
    };
  }, [refresh]);

  async function perform(section: ErrorSection, action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (active.current) setError({ section, message: failureMessage(failure) });
    } finally {
      if (active.current) await refresh();
      operation.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function openScanner() {
    if (Platform.OS === "web") {
      setError({ section: "dashboard", message: "Pairing is unavailable in the browser preview." });
      return;
    }
    await perform("dashboard", async () => {
      const permission = cameraPermission?.granted
        ? cameraPermission
        : await requestCameraPermission();
      if (!active.current) return;
      if (!permission.granted) {
        setError({
          section: "dashboard",
          message: "Allow camera access to scan the code in Home Dashboard Settings.",
        });
        return;
      }
      scanLocked.current = false;
      setScanning(true);
    });
  }

  function startAdding() {
    const isFirstWork = !status?.places.some((place) => place.kind === "work");
    setKind(isFirstWork ? "work" : "other");
    setName(isFirstWork ? "Work" : "");
    setEditor(true);
  }

  function checkStatus() {
    setError(null);
    void refresh();
  }

  const issue = status?.reason
    ? (explanation(status.reason) ?? "Place visit recording is unavailable.")
    : null;
  const recovery = status?.recovery
    ? (explanation(status.recovery) ?? "Visit sync needs attention. Check Home Dashboard Settings.")
    : null;
  const automaticIssue = automatic?.reason
    ? (explanation(automatic.reason) ??
      "Automatic location recording needs attention. Check Home Dashboard and Android settings.")
    : null;
  const captureIssue =
    automatic?.enabled && automatic.captureReason
      ? "Location capture did not start. Retry capture to resume recording."
      : null;
  const canRetryUpload =
    !!automatic &&
    (automatic.pendingCount > 0 ||
      automatic.reason === "automatic_tls_error" ||
      automatic.reason === "automatic_sync_rejected");

  const dashboardCard = status && (
    <Card style={styles.section}>
      <SectionHeader
        icon="home"
        title="Home Dashboard"
        color={colors.peach}
        background={colors.peachSurface}
      />
      {error?.section === "dashboard" && (
        <Text accessibilityLiveRegion="polite" style={styles.warning}>
          {error.message}
        </Text>
      )}
      {status.paired && !scanning && !pairing ? (
        <>
          <Text style={ui.muted}>{status.origin ? `Paired · ${status.origin}` : "Paired"}</Text>
          <PlaceAction
            label={status.recovery === "sync_rejected" ? "Retry sync" : "Check sync status"}
            color={colors.peach}
            disabled={busy}
            onPress={
              status.recovery === "sync_rejected"
                ? () => void perform("dashboard", () => native.retrySync())
                : checkStatus
            }
          />
          <PlaceAction
            label="Pair again"
            color={colors.peach}
            disabled={busy}
            onPress={() =>
              confirmAction(
                "Replace your dashboard pairing?",
                "If Home Dashboard still shows a paired phone, revoke it before creating a new code. Pairing again clears saved places and unsent visits or readings from this phone.",
                [
                  { text: "Cancel", style: "cancel" },
                  { text: "Scan new code", onPress: () => void openScanner() },
                ],
              )
            }
          />
        </>
      ) : scanning ? (
        <>
          <CameraView
            style={{ height: 230, borderRadius: 12, overflow: "hidden" }}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onMountError={() => {
              setScanning(false);
              setError({ section: "dashboard", message: "Could not open the camera." });
            }}
            onBarcodeScanned={({ data }) => {
              if (scanLocked.current) return;
              scanLocked.current = true;
              setScanning(false);
              const record = readPlaceVisitsPairing(data);
              if (record) setPairing(record);
              else
                setError({
                  section: "dashboard",
                  message: "Scan a Place visits pairing code from Home Dashboard Settings.",
                });
            }}
          />
          <Button label="Cancel scan" secondary onPress={() => setScanning(false)} />
        </>
      ) : pairing ? (
        <>
          <Text style={ui.text}>Pair with this dashboard?</Text>
          <Text selectable style={ui.muted}>
            {pairing.origin}
          </Text>
          <Button
            label="Confirm pairing"
            disabled={busy}
            onPress={() => {
              setPairing(null);
              void perform("dashboard", () => native.pair(pairing.origin, pairing.code));
            }}
          />
          <Button
            label="Cancel pairing"
            secondary
            disabled={busy}
            onPress={() => setPairing(null)}
          />
        </>
      ) : (
        <>
          <Text style={ui.muted}>Open Home Dashboard Settings to create a pairing code.</Text>
          <Button
            label={status.recovery ? "Pair again" : "Pair Home Dashboard"}
            disabled={busy}
            onPress={() => void openScanner()}
          />
        </>
      )}
    </Card>
  );

  return (
    <>
      {status && !status.paired && dashboardCard}
      {!status && error?.section === "places" && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.warning }}>
          {error.message}
        </Text>
      )}
      {!status && (
        <Button
          label={error ? "Check again" : "Checking place visits…"}
          secondary
          disabled={!error || busy}
          onPress={checkStatus}
        />
      )}

      {status && (
        <Card style={styles.section}>
          <SectionHeader
            icon="location"
            title="Saved places"
            color={colors.accent}
            background={colors.accentSurface}
          />
          <Text
            accessibilityLiveRegion="polite"
            style={[
              styles.status,
              status.recording && { color: issue ? colors.warning : colors.accent },
            ]}
          >
            {status.recording
              ? issue
                ? "Recording interrupted"
                : "Recording on"
              : "Recording off"}
          </Text>
          {status.paired && <Text style={ui.muted}>{syncText(status)}</Text>}
          {status.recording && (
            <PlaceAction
              label="Pause saved-place recording"
              color={colors.accent}
              disabled={busy}
              onPress={() => void perform("places", () => native.setRecording(false))}
            />
          )}
          <Text style={ui.muted}>
            For saved-place visits, the place coordinates stay on this phone. Home Dashboard
            receives place names and approximate visit times.
          </Text>
          {issue && status.paired && <Text style={styles.warning}>{issue}</Text>}
          {recovery && <Text style={styles.warning}>{recovery}</Text>}
          {error?.section === "places" && (
            <Text accessibilityLiveRegion="polite" style={styles.warning}>
              {error.message}
            </Text>
          )}
          {status.paired && (
            <>
              {status.places.length === 0 && <Text style={ui.muted}>No saved places yet.</Text>}
              {status.places.map((place) => (
                <View key={place.id} style={styles.placeRow}>
                  <View style={styles.placeIcon}>
                    <Ionicons
                      name={place.kind === "work" ? "briefcase-outline" : "location-outline"}
                      size={19}
                      color={colors.peach}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.placeName}>{place.name}</Text>
                    <Text style={ui.muted}>
                      {place.kind === "work" ? "Weekly Review · " : ""}
                      {place.radius} m radius
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${place.name}`}
                    accessibilityState={{ disabled: busy }}
                    style={({ pressed }) => [styles.remove, (busy || pressed) && { opacity: 0.55 }]}
                    disabled={busy}
                    onPress={() => {
                      confirmAction(
                        "Remove place?",
                        "The phone will stop monitoring it. Saved visits expire after 90 days.",
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Remove place",
                            style: "destructive",
                            onPress: () =>
                              void perform("places", () => native.removePlace(place.id)),
                          },
                        ],
                      );
                    }}
                  >
                    <Ionicons name="trash-outline" size={19} color={colors.muted} />
                  </Pressable>
                </View>
              ))}
              {editor ? (
                <View style={styles.editor}>
                  <Text accessibilityRole="header" style={styles.subheading}>
                    Add my current place
                  </Text>
                  <TextInput
                    style={ui.input}
                    accessibilityLabel="Place name"
                    value={name}
                    maxLength={40}
                    autoCorrect={false}
                    editable={!busy}
                    onChangeText={setName}
                  />
                  {!status.places.some((place) => place.kind === "work") && (
                    <Button
                      label={kind === "work" ? "Use as another place" : "Use as Work"}
                      secondary
                      disabled={busy}
                      onPress={() => setKind(kind === "work" ? "other" : "work")}
                    />
                  )}
                  <Text style={ui.muted}>
                    Save a single location reading on this phone as the centre of the place.
                  </Text>
                  {status.foregroundGranted ? (
                    <Button
                      label="Save current place"
                      disabled={busy || !name.trim()}
                      onPress={() => {
                        void perform("places", async () => {
                          await native.addCurrentPlace(name.trim(), kind);
                          if (active.current) setEditor(false);
                        });
                      }}
                    />
                  ) : (
                    <Button
                      label="Allow precise location"
                      disabled={busy}
                      onPress={() =>
                        void perform("places", () => native.requestForegroundPermission())
                      }
                    />
                  )}
                  <Button
                    label="Cancel"
                    secondary
                    disabled={busy}
                    onPress={() => setEditor(false)}
                  />
                </View>
              ) : (
                <Button
                  label="Add my current place"
                  secondary
                  disabled={busy || status.places.length >= 8}
                  onPress={startAdding}
                />
              )}
              {!status.recording && status.places.length > 0 && (
                <Button
                  label={
                    status.backgroundGranted
                      ? "Enable saved-place recording"
                      : "Allow background location"
                  }
                  disabled={busy || !status.foregroundGranted}
                  onPress={() => {
                    if (status.backgroundGranted) {
                      void perform("places", () => native.setRecording(true));
                    } else {
                      confirmAction(
                        "Record visits while the app is closed?",
                        "In Android Settings, choose Allow all the time for location. Then return here to enable recording.",
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Continue",
                            onPress: () =>
                              void perform("places", () => native.requestBackgroundPermission()),
                          },
                        ],
                      );
                    }
                  }}
                />
              )}
              {(!status.foregroundGranted || issue) && (
                <PlaceAction
                  label="Open Android settings"
                  color={colors.accent}
                  disabled={busy}
                  onPress={() => void perform("places", () => native.openLocationSettings())}
                />
              )}
            </>
          )}
        </Card>
      )}

      <Card style={styles.section}>
        <SectionHeader
          icon="navigate"
          title="Automatic stops"
          color={colors.lavender}
          background={colors.lavenderSurface}
        />
        {error?.section === "automatic" && (
          <Text accessibilityLiveRegion="polite" style={styles.warning}>
            {error.message}
          </Text>
        )}
        {!automaticAvailable ? (
          <Text style={ui.muted}>Automatic stops require an updated Android build.</Text>
        ) : automaticStatusError ? (
          <>
            <Text accessibilityLiveRegion="polite" style={{ color: colors.warning }}>
              Could not check automatic recording.
            </Text>
            <Button
              label="Check automatic recording"
              secondary
              disabled={busy}
              onPress={checkStatus}
            />
          </>
        ) : automatic ? (
          <>
            <Text
              accessibilityLiveRegion="polite"
              style={[
                styles.status,
                automatic.enabled && {
                  color: captureIssue || automaticIssue ? colors.warning : colors.lavender,
                },
              ]}
            >
              {automatic.enabled
                ? captureIssue || automaticIssue
                  ? "Recording needs attention"
                  : "Recording on"
                : "Recording off"}
            </Text>
            <Text style={ui.muted}>
              Your phone sends coordinates, capture times, and location accuracy only to your paired
              Home Dashboard. The Dashboard detects and names stops locally.
            </Text>
            <View style={styles.readings}>
              <Text style={ui.muted}>
                {automatic.lastCaptureAt === null
                  ? "No location reading captured yet"
                  : `Last reading captured ${new Date(automatic.lastCaptureAt).toLocaleString()}`}
              </Text>
              <Text style={ui.muted}>
                {automatic.lastUploadAt === null
                  ? "No readings uploaded yet"
                  : `Last uploaded ${new Date(automatic.lastUploadAt).toLocaleString()}`}
                {automatic.pendingCount > 0 ? ` · ${automatic.pendingCount} pending` : ""}
              </Text>
            </View>
            {automatic.expiredCount > 0 && (
              <Text accessibilityLiveRegion="polite" style={{ color: colors.warning }}>
                {automatic.expiredCount} unsent readings expired. Your timeline may have a gap.
              </Text>
            )}
            {automaticIssue && <Text style={{ color: colors.warning }}>{automaticIssue}</Text>}
            {captureIssue && (
              <Text accessibilityLiveRegion="polite" style={{ color: colors.warning }}>
                {captureIssue}
              </Text>
            )}
            {captureIssue && native.retryAutomaticCapture && (
              <PlaceAction
                label="Retry location capture"
                color={colors.lavender}
                disabled={busy}
                onPress={() => void perform("automatic", () => native.retryAutomaticCapture!())}
              />
            )}
            {automatic.enabled ? (
              <PlaceAction
                label="Pause automatic stops"
                color={colors.lavender}
                disabled={busy}
                onPress={() => {
                  confirmAction(
                    "Pause automatic stops?",
                    "Unsent readings will be removed from this phone. Manage uploaded history in Home Dashboard.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Pause",
                        onPress: () =>
                          void perform("automatic", () => native.setAutomaticRecording!(false)),
                      },
                    ],
                  );
                }}
              />
            ) : status?.paired ? (
              !status.foregroundGranted ? (
                <Button
                  label="Allow precise location"
                  disabled={busy}
                  onPress={() =>
                    void perform("automatic", () => native.requestForegroundPermission())
                  }
                />
              ) : !status.backgroundGranted ? (
                <Button
                  label="Allow background location"
                  disabled={busy}
                  onPress={() => {
                    confirmAction(
                      "Allow location in the background?",
                      "In Android Settings, choose Allow all the time for location. Then return here to enable automatic stops.",
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Continue",
                          onPress: () =>
                            void perform("automatic", () => native.requestBackgroundPermission()),
                        },
                      ],
                    );
                  }}
                />
              ) : (
                <Button
                  label="Enable automatic stops"
                  disabled={busy}
                  onPress={() => {
                    confirmAction(
                      "Enable automatic stops?",
                      "The phone will send coordinates, capture times, and location accuracy to your paired Home Dashboard, including when the app is closed.",
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Enable",
                          onPress: () =>
                            void perform("automatic", () => native.setAutomaticRecording!(true)),
                        },
                      ],
                    );
                  }}
                />
              )
            ) : (
              <Text style={ui.muted}>Pair Home Dashboard to enable automatic stops.</Text>
            )}
            {automatic.enabled && (
              <PlaceAction
                label={canRetryUpload ? "Retry readings upload" : "Check reading status"}
                color={colors.lavender}
                disabled={busy}
                onPress={
                  canRetryUpload
                    ? () => void perform("automatic", () => native.retryAutomaticUpload!())
                    : checkStatus
                }
              />
            )}
            {automatic.reason &&
              [
                "foreground_permission_required",
                "background_permission_required",
                "location_disabled",
              ].includes(automatic.reason) && (
                <PlaceAction
                  label="Open location settings"
                  color={colors.lavender}
                  disabled={busy}
                  onPress={() => void perform("automatic", () => native.openLocationSettings())}
                />
              )}
          </>
        ) : (
          <Text style={ui.muted}>Checking automatic recording…</Text>
        )}
      </Card>

      <Card style={styles.section}>
        <SectionHeader
          icon="notifications-outline"
          title="Hermes arrival & departure briefings"
          color={colors.accent}
          background={colors.accentSurface}
        />
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Text style={ui.text}>Local arrival & departure summaries</Text>
            <Text style={ui.muted}>
              Runs 100% locally on this device when arriving Home or leaving Work with pending
              Hermes reviews.
            </Text>
          </View>
          <Switch
            accessibilityLabel="Hermes arrival & departure briefings"
            value={placeBriefingTriggers}
            onValueChange={(value) => {
              try {
                setPlaceBriefingTriggers(value);
              } catch (e) {
                Alert.alert("Could not save setting", String(e));
              }
            }}
            thumbColor={placeBriefingTriggers ? colors.accent : colors.muted}
            trackColor={{ false: colors.border, true: colors.accentSurface }}
            style={styles.switchControl}
          />
        </View>
      </Card>

      {status?.paired && dashboardCard}
    </>
  );
}

function PlaceAction({
  label,
  color,
  disabled,
  onPress,
}: {
  label: string;
  color: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, (disabled || pressed) && { opacity: 0.55 }]}
    >
      <Text style={[styles.actionLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

function SectionHeader({
  icon,
  title,
  color,
  background,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  color: string;
  background: string;
}) {
  return (
    <View style={styles.sectionHeader}>
      <View style={[styles.sectionIcon, { backgroundColor: background }]}>
        <Ionicons name={icon} size={21} color={color} />
      </View>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { padding: 18, gap: 12, borderWidth: 1 },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
  sectionIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionTitle: { color: colors.text, fontSize: 18, fontWeight: "700", flex: 1 },
  subheading: { color: colors.text, fontSize: 16, fontWeight: "700" },
  status: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  warning: { color: colors.warning, fontSize: 13, lineHeight: 19 },
  placeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    backgroundColor: colors.raised,
    borderRadius: 16,
    paddingLeft: 12,
    paddingVertical: 4,
  },
  placeIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.peachSurface,
  },
  placeName: { color: colors.text, fontSize: 15, fontWeight: "700", marginBottom: 2 },
  remove: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  action: {
    minHeight: 48,
    minWidth: 48,
    alignSelf: "flex-start",
    justifyContent: "center",
    paddingVertical: 6,
  },
  actionLabel: { fontSize: 14, fontWeight: "700" },
  editor: { gap: 10, padding: 14, borderRadius: 16, backgroundColor: colors.raised },
  readings: { gap: 5, padding: 12, borderRadius: 14, backgroundColor: colors.raised },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  switchCopy: { flex: 1, gap: 4 },
  switchControl: { minWidth: 48, minHeight: 48 },
});
