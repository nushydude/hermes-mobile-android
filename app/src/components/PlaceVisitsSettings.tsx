import { useCallback, useEffect, useRef, useState } from "react";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Alert, AppState, Text, TextInput } from "react-native";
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

function NativePlaceVisitsSettings({ native }: { native: PlaceVisitsNativeModule }) {
  const [status, setStatus] = useState<PlaceVisitsStatus | null>(null);
  const [automatic, setAutomatic] = useState<AutomaticReadingsStatus | null>(null);
  const [automaticStatusError, setAutomaticStatusError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [pairing, setPairing] = useState<PlaceVisitsPairing | null>(null);
  const [editor, setEditor] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PlaceKind>("work");
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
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
        setError("Could not check place visits.");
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
    const focus = AppState.addEventListener("focus", () => {
      if (!operation.current) void refresh();
    });
    return () => {
      active.current = false;
      generation.current++;
      subscription.remove();
      focus.remove();
    };
  }, [refresh]);

  async function perform(action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (active.current) setError(failureMessage(failure));
    } finally {
      if (active.current) await refresh();
      operation.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function openScanner() {
    await perform(async () => {
      const permission = cameraPermission?.granted
        ? cameraPermission
        : await requestCameraPermission();
      if (!active.current) return;
      if (!permission.granted) {
        setError("Allow camera access to scan the code in Home Dashboard Settings.");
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

  return (
    <>
      {status && (
        <Card>
          <Text accessibilityRole="header" style={ui.text}>
            Saved-place visits
          </Text>
          <Text accessibilityLiveRegion="polite" style={ui.muted}>
            {status.recording ? (issue ? "Recording interrupted" : "On") : "Off"}
            {status.paired ? ` · ${syncText(status)}` : ""}
          </Text>
          {status.recording && (
            <Button
              label="Pause"
              secondary
              disabled={busy}
              onPress={() => void perform(() => native.setRecording(false))}
            />
          )}
          <Text style={ui.muted}>
            For saved-place visits, the place coordinates stay on this phone. Home Dashboard
            receives place names and approximate visit times.
          </Text>
          {issue && status.paired && <Text style={ui.muted}>{issue}</Text>}
          {recovery && <Text style={{ color: colors.warning }}>{recovery}</Text>}
        </Card>
      )}

      <Card>
        <Text accessibilityRole="header" style={ui.text}>
          Automatic stops
        </Text>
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
            <Text accessibilityLiveRegion="polite" style={ui.muted}>
              {automatic.enabled ? (automaticIssue ? "Recording needs attention" : "On") : "Off"}
            </Text>
            <Text style={ui.muted}>
              Your phone sends coordinates, capture times, and location accuracy only to your paired
              Home Dashboard. The Dashboard detects and names stops locally.
            </Text>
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
            {automatic.expiredCount > 0 && (
              <Text accessibilityLiveRegion="polite" style={{ color: colors.warning }}>
                {automatic.expiredCount} unsent readings expired. Your timeline may have a gap.
              </Text>
            )}
            {automaticIssue && <Text style={{ color: colors.warning }}>{automaticIssue}</Text>}
            {automatic.enabled ? (
              <Button
                label="Pause automatic stops"
                secondary
                disabled={busy}
                onPress={() => {
                  Alert.alert(
                    "Pause automatic stops?",
                    "Unsent readings will be removed from this phone. Manage uploaded history in Home Dashboard.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Pause",
                        onPress: () => void perform(() => native.setAutomaticRecording!(false)),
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
                  onPress={() => void perform(() => native.requestForegroundPermission())}
                />
              ) : !status.backgroundGranted ? (
                <Button
                  label="Allow background location"
                  disabled={busy}
                  onPress={() => {
                    Alert.alert(
                      "Allow location in the background?",
                      "In Android Settings, choose Allow all the time for location. Then return here to enable automatic stops.",
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Continue",
                          onPress: () => void perform(() => native.requestBackgroundPermission()),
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
                    Alert.alert(
                      "Enable automatic stops?",
                      "The phone will send coordinates, capture times, and location accuracy to your paired Home Dashboard, including when the app is closed.",
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Enable",
                          onPress: () => void perform(() => native.setAutomaticRecording!(true)),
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
              <Button
                label={
                  automatic.pendingCount > 0 ? "Retry readings upload" : "Check reading status"
                }
                secondary
                disabled={busy}
                onPress={
                  automatic.pendingCount > 0
                    ? () => void perform(() => native.retryAutomaticUpload!())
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
                <Button
                  label="Open location settings"
                  secondary
                  disabled={busy}
                  onPress={() => void perform(() => native.openLocationSettings())}
                />
              )}
          </>
        ) : (
          <Text style={ui.muted}>Checking automatic recording…</Text>
        )}
      </Card>

      {error && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.warning }}>
          {error}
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

      {status?.paired && (
        <>
          {status.places.map((place) => (
            <Card key={place.id}>
              <Text style={ui.text}>{place.name}</Text>
              <Text style={ui.muted}>
                {place.kind === "work" ? "Weekly Review · " : ""}
                {place.radius} m radius
              </Text>
              <Button
                label={`Remove ${place.name}`}
                secondary
                disabled={busy}
                onPress={() => {
                  Alert.alert(
                    "Remove place?",
                    "The phone will stop monitoring it. Saved visits expire after 90 days.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Remove place",
                        style: "destructive",
                        onPress: () => void perform(() => native.removePlace(place.id)),
                      },
                    ],
                  );
                }}
              />
            </Card>
          ))}
          {editor ? (
            <Card>
              <Text accessibilityRole="header" style={ui.text}>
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
                    void perform(async () => {
                      await native.addCurrentPlace(name.trim(), kind);
                      if (active.current) setEditor(false);
                    });
                  }}
                />
              ) : (
                <Button
                  label="Allow precise location"
                  disabled={busy}
                  onPress={() => void perform(() => native.requestForegroundPermission())}
                />
              )}
              <Button label="Cancel" secondary disabled={busy} onPress={() => setEditor(false)} />
            </Card>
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
                  void perform(() => native.setRecording(true));
                } else {
                  Alert.alert(
                    "Record visits while the app is closed?",
                    "In Android Settings, choose Allow all the time for location. Then return here to enable recording.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Continue",
                        onPress: () => void perform(() => native.requestBackgroundPermission()),
                      },
                    ],
                  );
                }
              }}
            />
          )}
          {(!status.foregroundGranted || issue) && (
            <Button
              label="Open Android settings"
              secondary
              disabled={busy}
              onPress={() => void perform(() => native.openLocationSettings())}
            />
          )}
        </>
      )}

      {status && (
        <Card>
          <Text accessibilityRole="header" style={ui.text}>
            Home Dashboard
          </Text>
          {status.paired && !scanning && !pairing ? (
            <>
              <Text style={ui.muted}>{status.origin ? `Paired · ${status.origin}` : "Paired"}</Text>
              <Button
                label={status.recovery === "sync_rejected" ? "Retry sync" : "Check sync status"}
                secondary
                disabled={busy}
                onPress={
                  status.recovery === "sync_rejected"
                    ? () => void perform(() => native.retrySync())
                    : checkStatus
                }
              />
              <Button
                label="Pair again"
                secondary
                disabled={busy}
                onPress={() =>
                  Alert.alert(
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
                  setError("Could not open the camera.");
                }}
                onBarcodeScanned={({ data }) => {
                  if (scanLocked.current) return;
                  scanLocked.current = true;
                  setScanning(false);
                  const record = readPlaceVisitsPairing(data);
                  if (record) setPairing(record);
                  else setError("Scan a Place visits pairing code from Home Dashboard Settings.");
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
                  void perform(() => native.pair(pairing.origin, pairing.code));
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
      )}
    </>
  );
}
