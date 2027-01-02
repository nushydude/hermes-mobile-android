import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Application from "expo-application";
import * as Clipboard from "expo-clipboard";
import { actionHaptic } from "../components/haptics";
import { alertCoverage } from "../components/alertCoverage";
import { appLock } from "../components/AppLockCover";
import { monitorStatusText } from "../components/monitorStatus";
import { useFleetStore } from "../state/fleetStore";
import { NtfyAlertsCard } from "../components/NtfyAlertsCard";
import { PlaceVisitsSettings } from "../components/PlaceVisitsSettings";
import { PreferenceSwitch } from "../components/PreferenceSwitch";
import { connectionMessage } from "../components/status";
import { Button, Card, ui } from "../components/UI";
import { useBack } from "../components/useBack";
import { useNotificationPermission } from "../components/useNotificationPermission";
import { getMonitorStatus, subscribeMonitorStatus } from "../notifications";
import {
  setBackgroundAudio,
  setSpeakEarly,
  setCollectTimings,
  setMonitorMode,
  setShowActivity,
  setSpeakReplies,
  setWidgetShowTitles,
  useAppLockWanted,
  useBackgroundAudio,
  useSpeakEarly,
  useMonitorMode,
  useShowActivity,
  useSpeakReplies,
  useWidgetShowTitles,
} from "../preferences";
import { useAppStore } from "../state";
import { conversationDiagnostics } from "../state/conversationDiagnostics";
import { mobileTelemetry } from "../state/mobileTelemetry";
import { ensureMobileTelemetryConfigured } from "../state/mobileTelemetryWatch";
import { placeVisitsNative, type MobileTelemetryStatus } from "../components/placeVisitsNative";
import { colors, spacing } from "../theme";
import { showError } from "../components/showError";

type IconName = ComponentProps<typeof Ionicons>["name"];

const tabs = [
  {
    id: "chats",
    label: "Chats",
    icon: "chatbubbles-outline",
    color: colors.lavender,
    surface: colors.lavenderSurface,
  },
  {
    id: "connection",
    label: "Connection",
    icon: "hardware-chip-outline",
    color: colors.accent,
    surface: colors.accentSurface,
  },
  {
    id: "places",
    label: "Place visits",
    icon: "location-outline",
    color: colors.peach,
    surface: colors.peachSurface,
  },
  {
    id: "about",
    label: "About",
    icon: "information-circle-outline",
    color: colors.lavender,
    surface: colors.lavenderSurface,
  },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  icon: IconName;
  color: string;
  surface: string;
}>;

export function SettingsScreen({
  onBack,
  onSetup,
  initialTab = "chats",
}: {
  onBack: () => void;
  onSetup: () => void;
  initialTab?: (typeof tabs)[number]["id"];
}) {
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>(initialTab);
  const { fontScale, width } = useWindowDimensions();
  const wrapTabs = width < 345 || fontScale > 1.2;

  useBack(true, onBack);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to chats"
            onPress={onBack}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          >
            <Ionicons name="chevron-back" size={23} color={colors.lavender} />
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>
            Settings
          </Text>
        </View>
        <View accessibilityRole="tablist" style={styles.tabs}>
          {tabs.map((item) => {
            const selected = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityLabel={item.label}
                aria-selected={selected}
                onPress={() => {
                  if (selected) return;
                  actionHaptic();
                  setTab(item.id);
                }}
                style={({ pressed }) => [
                  styles.tab,
                  wrapTabs && styles.wrappedTab,
                  selected && { backgroundColor: item.surface, borderColor: item.color },
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons name={item.icon} size={19} color={item.color} />
                <Text style={[styles.tabLabel, selected && { color: item.color }]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView
        key={tab}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {tab === "chats" && <ChatPreferences />}
        {tab === "connection" && <ConnectionPreferences onSetup={onSetup} />}
        {tab === "places" && <PlaceVisitsSettings />}
        {tab === "about" && <AboutPreferences />}
      </ScrollView>
    </View>
  );
}

function SettingsCard({
  title,
  icon,
  color,
  surface,
  children,
}: {
  title: string;
  icon: IconName;
  color: string;
  surface: string;
  children: ReactNode;
}) {
  return (
    <Card style={styles.card}>
      <View style={styles.cardHeading}>
        <View style={[styles.iconTile, { backgroundColor: surface }]}>
          <Ionicons name={icon} size={21} color={color} />
        </View>
        <Text accessibilityRole="header" style={styles.cardTitle}>
          {title}
        </Text>
      </View>
      {children}
    </Card>
  );
}

function AppLockSettings() {
  const wanted = useAppLockWanted();
  if (!appLock.available) return null;
  return (
    <SettingsCard
      title="Privacy"
      icon="lock-closed-outline"
      color={colors.accent}
      surface={colors.accentSurface}
    >
      <PreferenceSwitch
        label="App lock"
        description={
          "Ask for your fingerprint, face or PIN when you open Hermes, or come back after a minute. " +
          "The app switcher then hides your chats, and before Android 13 screenshots stop working. " +
          "Alerts, the widget and the Quick Settings tile still show what they show now."
        }
        value={wanted}
        onChange={(value) => {
          appLock.setWanted(value).catch((e: unknown) => showError("Could not save setting", e));
        }}
      />
    </SettingsCard>
  );
}

function ChatPreferences() {
  const showActivity = useShowActivity();
  const speakReplies = useSpeakReplies();
  const speakEarly = useSpeakEarly();
  const backgroundAudio = useBackgroundAudio();
  const showNames = useWidgetShowTitles();
  return (
    <>
      <SettingsCard
        title="Conversation activity"
        icon="pulse-outline"
        color={colors.lavender}
        surface={colors.lavenderSurface}
      >
        <PreferenceSwitch
          label="Show reasoning and tool activity"
          value={showActivity}
          onChange={(value) => {
            try {
              setShowActivity(value);
            } catch (e) {
              showError("Could not save setting", e);
            }
          }}
        />
      </SettingsCard>
      <SettingsCard
        title="Spoken replies"
        icon="volume-medium-outline"
        color={colors.peach}
        surface={colors.peachSurface}
      >
        <PreferenceSwitch
          label="Read typed replies aloud"
          description="Voice conversations always speak the replies."
          value={speakReplies === true}
          onChange={(value) => {
            try {
              setSpeakReplies(value);
            } catch (e) {
              showError("Could not save setting", e);
            }
          }}
        />
        <PreferenceSwitch
          label="Start speaking early (trial)"
          description={
            "In a voice conversation, hear Hermes while it is still writing, also what it says " +
            "between its steps. When this is off, you hear only complete replies."
          }
          value={speakEarly}
          onChange={(value) => {
            try {
              setSpeakEarly(value);
            } catch (e) {
              showError("Could not save setting", e);
            }
          }}
        />
        <PreferenceSwitch
          label="Keep reading when screen locks"
          description="Continue spoken reply playback if you lock the screen or switch apps."
          value={backgroundAudio}
          onChange={(value) => {
            try {
              setBackgroundAudio(value);
            } catch (e) {
              showError("Could not save setting", e);
            }
          }}
        />
      </SettingsCard>
      <SettingsCard
        title="Outside the app"
        icon="apps-outline"
        color={colors.lavender}
        surface={colors.lavenderSurface}
      >
        <PreferenceSwitch
          label="Show chat names"
          description={
            "Hold the app icon to open a recent chat, share from another app straight to one, and see " +
            "which chat is working in the widget. App lock does not hide these names."
          }
          value={showNames}
          onChange={(value) => {
            try {
              setWidgetShowTitles(value);
            } catch (e) {
              showError("Could not save setting", e);
            }
          }}
        />
      </SettingsCard>
      <AppLockSettings />
    </>
  );
}

const monitorModes = [
  ["off", "Off"],
  ["whileturnruns", "While running"],
  ["always", "Always"],
] as const;

function ConnectionPreferences({ onSetup }: { onSetup: () => void }) {
  const { approvalDiscoverySupported } = useFleetStore();
  const monitorMode = useMonitorMode();
  const monitorState = useSyncExternalStore(
    subscribeMonitorStatus,
    getMonitorStatus,
    getMonitorStatus,
  );
  const { connection, gatewayUsesTailscale, vpnActive } = useAppStore((state) => ({
    connection: state.connection,
    gatewayUsesTailscale: state.gatewayUsesTailscale,
    vpnActive: state.vpnActive,
  }));
  const connectionStatus =
    connection === "ready"
      ? "Connected"
      : connectionMessage(connection, gatewayUsesTailscale, vpnActive);
  const { permission, failed: permissionFailed, change } = useNotificationPermission();

  return (
    <>
      <SettingsCard
        title="Gateway"
        icon="link-outline"
        color={colors.accent}
        surface={colors.accentSurface}
      >
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.description, connection === "ready" && styles.connected]}
        >
          {connectionStatus}
        </Text>
        <Button label="Connection setup" secondary onPress={onSetup} />
      </SettingsCard>
      <SettingsCard
        title="Background monitor"
        icon="radio-outline"
        color={colors.lavender}
        surface={colors.lavenderSurface}
      >
        <Text accessibilityLiveRegion="polite" style={styles.description}>
          {monitorStatusText[monitorState]}
        </Text>
        <Text style={styles.description}>{alertCoverage(approvalDiscoverySupported)}</Text>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Background monitor mode"
          style={styles.modeOptions}
        >
          {monitorModes.map(([mode, label]) => {
            const checked = monitorMode === mode;
            return (
              <Pressable
                key={mode}
                accessibilityRole="radio"
                aria-checked={checked}
                onPress={() => {
                  try {
                    setMonitorMode(mode);
                  } catch {
                    Alert.alert("Could not save setting");
                  }
                }}
                style={({ pressed }) => [
                  styles.mode,
                  checked && styles.modeSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.modeLabel, checked && { color: colors.ink }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      </SettingsCard>
      <NtfyAlertsCard monitorMode={monitorMode} permission={permission} />
      <SettingsCard
        title="Notifications"
        icon="notifications-outline"
        color={colors.peach}
        surface={colors.peachSurface}
      >
        <Text accessibilityLiveRegion="polite" style={styles.description}>
          {permission === "enabled"
            ? "Notifications enabled"
            : permission === "blocked"
              ? "Notifications blocked"
              : permission === "request"
                ? "Notifications not enabled"
                : permissionFailed
                  ? "Could not check notification status"
                  : "Checking notification status…"}
        </Text>
        {(permission || permissionFailed) && (
          <Button
            label={permission === "request" ? "Enable notifications" : "Manage notifications"}
            secondary
            onPress={() => {
              actionHaptic();
              change().catch(() => Alert.alert("Could not open notification settings"));
            }}
          />
        )}
      </SettingsCard>
    </>
  );
}

function formatTelemetryError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("not_paired")) return "Pair Home Dashboard in Place visits first.";
  if (message.includes("credential_unavailable"))
    return "Stored Home Dashboard credential is temporarily unavailable. Unlock the phone and try again.";
  if (message.includes("mobile_telemetry_disabled"))
    return "Enable Accept Hermes Mobile telemetry in Home Dashboard (/learning?tab=ux) first.";
  if (message.includes("dashboard_update_required"))
    return "Update Home Dashboard to a release that supports mobile telemetry.";
  if (message.includes("mobile_telemetry_pair_again"))
    return "Home Dashboard rejected the paired credential. Pair again in Place visits.";
  if (message.includes("mobile_telemetry_tls_error"))
    return "Could not verify Home Dashboard's TLS certificate.";
  if (message.includes("mobile_telemetry_connection_unavailable"))
    return "Could not reach Home Dashboard. Check your tailnet connection and try again.";
  if (message.includes("mobile_telemetry_unavailable"))
    return "Home Dashboard could not handle telemetry right now. Try again shortly.";
  return message || "Make sure Home Dashboard is paired and enabled.";
}

function AboutPreferences() {
  const [timingEnabled, setTimingEnabled] = useState(() => conversationDiagnostics.isEnabled());
  const [telemetryStatus, setTelemetryStatus] = useState<MobileTelemetryStatus | null>(null);
  const [telemetryBusy, setTelemetryBusy] = useState(false);

  const refreshTelemetry = () => {
    ensureMobileTelemetryConfigured();
    void mobileTelemetry.syncFromNative().then((status) => setTelemetryStatus(status));
  };
  useEffect(refreshTelemetry, []);

  const handleToggleTelemetry = async (next: boolean) => {
    if (!placeVisitsNative?.setMobileTelemetryEnabled) return;
    setTelemetryBusy(true);
    try {
      await placeVisitsNative.setMobileTelemetryEnabled(next);
      mobileTelemetry.setEnabled(next);
      refreshTelemetry();
    } catch (error) {
      Alert.alert("Could not update telemetry", formatTelemetryError(error));
    } finally {
      setTelemetryBusy(false);
    }
  };
  return (
    <>
      <SettingsCard
        title="Hermes Mobile"
        icon="sparkles-outline"
        color={colors.peach}
        surface={colors.peachSurface}
      >
        <Text style={styles.description}>
          Installed version {Application.nativeApplicationVersion ?? "unknown"}
          {Application.nativeBuildVersion ? ` (${Application.nativeBuildVersion})` : ""}
        </Text>
      </SettingsCard>
      <SettingsCard
        title="Diagnostics"
        icon="stopwatch-outline"
        color={colors.lavender}
        surface={colors.lavenderSurface}
      >
        <PreferenceSwitch
          label="Collect response timings"
          description="This setting persists after restart. Only timing, size and render counts are collected and held in memory. Turning this off clears them."
          value={timingEnabled}
          onChange={(value) => {
            conversationDiagnostics.setEnabled(value);
            setTimingEnabled(value);
            try {
              setCollectTimings(value);
            } catch {
              Alert.alert("Could not save setting", "It applies until the app restarts.");
            }
          }}
        />
        {timingEnabled && (
          <Button
            secondary
            label="Copy response timings"
            onPress={() => {
              void Clipboard.setStringAsync(JSON.stringify(conversationDiagnostics.report())).catch(
                () => Alert.alert("Could not copy timings"),
              );
            }}
          />
        )}
        <PreferenceSwitch
          label="Self-improvement telemetry"
          description="Sends zero-PII usage, timing, error, and frustration metrics (plus optional friction notes) to your paired Home Dashboard. Off by default. Never sends chat text, prompts, titles, or URLs."
          value={telemetryStatus?.enabled ?? mobileTelemetry.isEnabled()}
          disabled={telemetryBusy || !placeVisitsNative?.setMobileTelemetryEnabled}
          onChange={(value) => void handleToggleTelemetry(value)}
        />
        {telemetryStatus && (
          <Text style={ui.muted}>
            {telemetryStatus.paired ? "Home Dashboard paired" : "Not paired (pair in Place visits)"}
            {telemetryStatus.enabled
              ? ` · ${telemetryStatus.pendingEvents} events, ${telemetryStatus.pendingFriction} notes queued`
              : ""}
            {telemetryStatus.reason ? ` · ${telemetryStatus.reason.replace(/_/g, " ")}` : ""}
          </Text>
        )}
        {(telemetryStatus?.enabled ?? false) && (
          <>
            <Button
              secondary
              label="Report friction"
              onPress={() => mobileTelemetry.requestFrictionSheet("settings")}
            />
            <Button
              secondary
              label="Retry telemetry upload"
              onPress={() => {
                void placeVisitsNative
                  ?.retryMobileTelemetryUpload?.()
                  .then(refreshTelemetry)
                  .catch(() => Alert.alert("Could not retry upload"));
              }}
            />
            <Button
              secondary
              label="Clear queued telemetry"
              onPress={() => {
                void placeVisitsNative
                  ?.clearMobileTelemetry?.()
                  .then(refreshTelemetry)
                  .catch(() => Alert.alert("Could not clear queue"));
              }}
            />
          </>
        )}
      </SettingsCard>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: spacing.page,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 16,
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { color: colors.text, fontSize: 30, fontWeight: "800", letterSpacing: -0.6, flex: 1 },
  back: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.lavenderSurface,
    borderRadius: 15,
  },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tab: {
    flex: 1,
    minHeight: 62,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 3,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
  },
  wrappedTab: { flexBasis: "47%" },
  tabLabel: { color: colors.text, fontSize: 12, fontWeight: "700", textAlign: "center" },
  content: {
    paddingHorizontal: spacing.page,
    paddingTop: 20,
    paddingBottom: 28,
    gap: 14,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
  },
  card: { gap: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 16 },
  cardHeading: { flexDirection: "row", alignItems: "center", gap: 11 },
  cardTitle: { flex: 1, color: colors.text, fontSize: 17, fontWeight: "700" },
  iconTile: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 13,
  },
  description: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  connected: { color: colors.accent },
  modeOptions: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  mode: {
    backgroundColor: colors.raised,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 48,
    minWidth: 48,
    justifyContent: "center",
  },
  modeSelected: { backgroundColor: colors.accent },
  modeLabel: { color: colors.text, fontSize: 14, fontWeight: "700" },
  pressed: { opacity: 0.7 },
});
