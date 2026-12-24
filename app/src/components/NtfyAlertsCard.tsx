import { useEffect, useRef, useState } from "react";
import { Alert, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { CameraView, useCameraPermissions } from "expo-camera";
import { actionHaptic } from "./haptics";
import type { PermissionState } from "./notificationPermission";
import { Button, Card, ui } from "./UI";
import { useBack } from "./useBack";
import {
  clearNtfySubscription,
  initializeNtfy,
  retryNtfyNow,
  saveNtfySubscription,
  useNtfyState,
} from "../ntfyClient";
import { setMonitorMode, type MonitorMode } from "../preferences";
import { colors } from "../theme";

type CardMode = "idle" | "scanning" | "manualEntry" | "replaceChoice";

export function NtfyAlertsCard({
  monitorMode,
  permission,
}: {
  monitorMode: MonitorMode;
  permission: PermissionState | null;
}) {
  if (Platform.OS === "web") {
    return (
      <Card style={styles.card}>
        <CardHeading />
        <Text style={styles.description}>PC alerts are available in the Android app.</Text>
      </Card>
    );
  }

  return <NativeNtfyAlertsCard monitorMode={monitorMode} permission={permission} />;
}

function CardHeading() {
  return (
    <View style={styles.cardHeading}>
      <View style={[styles.iconTile, { backgroundColor: colors.accentSurface }]}>
        <Ionicons name="flash-outline" size={21} color={colors.accent} />
      </View>
      <Text accessibilityRole="header" style={styles.cardTitle}>
        PC alerts (ntfy)
      </Text>
    </View>
  );
}

function NativeNtfyAlertsCard({
  monitorMode,
  permission,
}: {
  monitorMode: MonitorMode;
  permission: PermissionState | null;
}) {
  const ntfy = useNtfyState();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [mode, setMode] = useState<CardMode>("idle");
  const [urlInput, setUrlInput] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scanLocked = useRef(false);
  const mounted = useRef(true);
  useBack(mode !== "idle", () => {
    if (!busy) cancelFlow();
  });

  useEffect(() => {
    mounted.current = true;
    void initializeNtfy();
    return () => {
      mounted.current = false;
    };
  }, []);

  async function saveCandidate(rawUrl: string, onErrorMode: CardMode) {
    setBusy(true);
    setInlineError(null);
    try {
      await saveNtfySubscription(rawUrl);
      if (!mounted.current) return;
      setMode("idle");
      setInlineError(null);
    } catch (err) {
      if (!mounted.current) return;
      setMode(onErrorMode);
      setInlineError(
        err instanceof Error && err.message
          ? err.message
          : "URL must be a private *.ts.net ntfy topic.",
      );
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function openScanner() {
    if (busy) return;
    actionHaptic();
    setBusy(true);
    setInlineError(null);
    try {
      const granted = cameraPermission?.granted
        ? cameraPermission
        : await requestCameraPermission();
      if (!mounted.current) return;
      if (!granted.granted) {
        setInlineError("Allow camera access to scan the PC alerts QR code.");
        return;
      }
      scanLocked.current = false;
      setMode("scanning");
    } catch {
      if (mounted.current) {
        setInlineError("Could not open the camera.");
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function openManualEntry() {
    actionHaptic();
    setUrlInput("");
    setInlineError(null);
    setMode("manualEntry");
  }

  function cancelFlow() {
    actionHaptic();
    setUrlInput("");
    setInlineError(null);
    setMode("idle");
  }

  function handleSaveManual() {
    if (busy) return;
    actionHaptic();
    const candidate = urlInput;
    setUrlInput("");
    void saveCandidate(candidate, "manualEntry");
  }

  async function handleDisconnect() {
    if (busy) return;
    setBusy(true);
    setInlineError(null);
    try {
      await clearNtfySubscription();
      if (mounted.current) setMode("idle");
    } catch {
      if (mounted.current) {
        setInlineError("Could not disconnect PC alerts.");
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function confirmDisconnect() {
    actionHaptic();
    Alert.alert(
      "Disconnect PC alerts?",
      "This removes the saved ntfy subscription from this device and stops receiving PC alerts.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: () => {
            void handleDisconnect();
          },
        },
      ],
    );
  }

  function enableAlwaysMonitor() {
    actionHaptic();
    try {
      setMonitorMode("always");
    } catch {
      Alert.alert("Could not save setting");
    }
  }

  const host = ntfy.hostLabel ? ` · ${ntfy.hostLabel}` : "";
  const statusLine =
    ntfy.status === "connected"
      ? `Connected${host}`
      : ntfy.status === "connecting"
        ? `Connecting${host}`
        : ntfy.status === "reconnecting"
          ? `Reconnecting${host}`
          : ntfy.status === "error"
            ? `Error${host}`
            : ntfy.loaded
              ? "Not set up"
              : "Checking PC alerts…";

  const statusColor =
    ntfy.status === "connected"
      ? colors.accent
      : ntfy.status === "reconnecting"
        ? colors.warning
        : ntfy.status === "error"
          ? colors.danger
          : colors.muted;

  return (
    <Card style={styles.card}>
      <CardHeading />

      {mode === "scanning" ? (
        <>
          <CameraView
            style={styles.camera}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onMountError={() => {
              setMode("idle");
              setInlineError("Could not open the camera.");
            }}
            onBarcodeScanned={({ data }) => {
              if (scanLocked.current) return;
              scanLocked.current = true;
              setMode("idle");
              void saveCandidate(data, "idle");
            }}
          />
          <Button label="Cancel scan" secondary disabled={busy} onPress={cancelFlow} />
        </>
      ) : mode === "manualEntry" ? (
        <>
          <Text style={styles.description}>
            Paste the private ntfy:// or https:// Tailscale subscription URL from your PC.
          </Text>
          <TextInput
            style={ui.input}
            value={urlInput}
            onChangeText={(text) => {
              setUrlInput(text);
              if (inlineError) setInlineError(null);
            }}
            secureTextEntry={true}
            placeholder="ntfy://host.ts.net/topic"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="ntfy subscription URL"
            editable={!busy}
            onSubmitEditing={handleSaveManual}
            returnKeyType="done"
          />
          {inlineError && (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {inlineError}
            </Text>
          )}
          <Button label="Save" disabled={busy} onPress={handleSaveManual} />
          <Button label="Cancel" secondary disabled={busy} onPress={cancelFlow} />
        </>
      ) : mode === "replaceChoice" ? (
        <>
          <Text style={styles.description}>
            Choose how to replace your saved PC alerts subscription. Your current subscription stays
            active until the new URL validates.
          </Text>
          {inlineError && (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {inlineError}
            </Text>
          )}
          <Button label="Scan QR code" disabled={busy} onPress={() => void openScanner()} />
          <Button
            label="Enter subscription URL"
            secondary
            disabled={busy}
            onPress={openManualEntry}
          />
          <Button label="Cancel" secondary disabled={busy} onPress={cancelFlow} />
        </>
      ) : ntfy.configured ? (
        <>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.statusLine, { color: statusColor }]}
          >
            {statusLine}
          </Text>
          {ntfy.changedAt !== null && (
            <Text style={styles.description}>
              {ntfy.status === "connected" ? "Connected since" : "Not connected since"}{" "}
              {new Date(ntfy.changedAt).toLocaleString()}
            </Text>
          )}
          {ntfy.status === "error" && ntfy.errorMessage && (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {ntfy.errorMessage}
            </Text>
          )}
          {ntfy.status === "reconnecting" && (
            <Text style={styles.description}>
              Check that Tailscale is connected and your PC ntfy server is running.
            </Text>
          )}
          <Text style={styles.description}>
            Topic stored securely on this device. Duplicate alerts for open chats are suppressed
            automatically.
          </Text>
          {monitorMode !== "always" && (
            <View style={styles.warningCallout}>
              <Text style={styles.warningText}>
                {monitorMode === "off"
                  ? "Background monitor is off. Set it to Always to receive PC alerts while Hermes Mobile is in the background."
                  : "Background monitor only runs during active replies. Set it to Always to receive PC alerts while Hermes Mobile is in the background."}
              </Text>
              <Button label="Turn on Always" disabled={busy} onPress={enableAlwaysMonitor} />
            </View>
          )}
          {(permission === "blocked" || permission === "request") && (
            <Text style={styles.permissionHint}>
              {permission === "blocked"
                ? "Notifications are blocked in Android settings. Manage them in the Notifications card below."
                : "Notifications are not enabled yet. Enable them in the Notifications card below."}
            </Text>
          )}
          {inlineError && (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {inlineError}
            </Text>
          )}
          {(ntfy.status === "reconnecting" || ntfy.status === "error") && (
            <Button
              label="Retry now"
              secondary
              disabled={busy}
              onPress={() => {
                actionHaptic();
                retryNtfyNow();
              }}
            />
          )}
          <Button
            label="Replace subscription"
            secondary
            disabled={busy}
            onPress={() => {
              actionHaptic();
              setInlineError(null);
              setMode("replaceChoice");
            }}
          />
          <Button label="Disconnect" secondary disabled={busy} onPress={confirmDisconnect} />
        </>
      ) : (
        <>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.description, { color: statusColor }]}
          >
            {statusLine}
          </Text>
          <Text style={styles.description}>
            Receive alerts from your PC Hermes hook directly in Hermes Mobile over Tailscale — no
            separate ntfy app needed.
          </Text>
          {ntfy.status === "error" && ntfy.errorMessage && (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {ntfy.errorMessage}
            </Text>
          )}
          {inlineError && (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {inlineError}
            </Text>
          )}
          <Button label="Scan QR code" disabled={busy} onPress={() => void openScanner()} />
          <Button
            label="Enter subscription URL"
            secondary
            disabled={busy}
            onPress={openManualEntry}
          />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 16,
  },
  cardHeading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
  },
  cardTitle: {
    flex: 1,
    color: colors.text,
    fontSize: 17,
    fontWeight: "700",
  },
  iconTile: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 13,
  },
  description: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 20,
  },
  statusLine: {
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 20,
  },
  error: {
    color: colors.danger,
    fontSize: 13,
    lineHeight: 18,
  },
  permissionHint: {
    color: colors.warning,
    fontSize: 13,
    lineHeight: 18,
  },
  warningCallout: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  warningText: {
    color: colors.warning,
    fontSize: 13,
    lineHeight: 19,
  },
  camera: {
    height: 230,
    borderRadius: 12,
    overflow: "hidden",
  },
});
