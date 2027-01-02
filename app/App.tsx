import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { Button, ui } from "./src/components/UI";
import { ErrorBoundary, LEAVE_CHAT } from "./src/components/ErrorBoundary";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { appManager, useAppStore } from "./src/state";
import { colors } from "./src/theme";
import { SetupScreen } from "./src/screens/SetupScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { setupNotifications } from "./src/notifications";
import { watchTemporaryFiles } from "./src/temporaryFiles";
import { startConnectionGrace } from "./src/components/useConnectionGrace";
import { ChatScreen } from "./src/screens/ChatScreen";
import { SecureRequestModal } from "./src/components/SecureRequestModal";
import { AppLockCover, watchAppLock } from "./src/components/AppLockCover";
import { IncomingShareSheet } from "./src/sharing/IncomingShareSheet";
import { watchLauncherChats } from "./src/sharing/launcherChats";
import { FrictionReportSheet } from "./src/components/FrictionReportSheet";
import { mobileTelemetry, type MobileScreenId } from "./src/state/mobileTelemetry";
import { watchMobileTelemetry } from "./src/state/mobileTelemetryWatch";
export default function App() {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="light" />
        <AppLockCover>
          <ErrorBoundary name="Hermes Mobile">
            <Screens />
          </ErrorBoundary>
        </AppLockCover>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
function Screens() {
  const state = useAppStore((s) => ({
    // A tap on a notification can finish the start too.
    started: s.started,
    credentialsConfigured: s.credentialsConfigured,
    activeSessionId: s.activeSessionId,
    secureRequested: !!s.secureRequest,
  }));
  const [setup, setSetup] = useState(false);
  const [initFailed, setInitFailed] = useState(false);
  const [frictionScreen, setFrictionScreen] = useState<MobileScreenId | null>(null);
  useEffect(() => {
    startConnectionGrace();
  }, []);
  useEffect(() => setupNotifications(), []);
  useEffect(() => watchTemporaryFiles(), []);
  useEffect(() => watchAppLock(), []);
  useEffect(() => watchLauncherChats(), []);
  useEffect(() => watchMobileTelemetry(), []);
  useEffect(() => mobileTelemetry.onFrictionRequested((screen) => setFrictionScreen(screen)), []);
  useEffect(() => {
    if (!state.started) return;
    if (!state.credentialsConfigured || setup) mobileTelemetry.trackScreen("setup");
    else if (state.activeSessionId) mobileTelemetry.trackScreen("chat");
    else mobileTelemetry.trackScreen("home");
  }, [state.started, state.credentialsConfigured, setup, state.activeSessionId]);
  const initialize = () => {
    setInitFailed(false);
    void appManager.initialize().catch(() => setInitFailed(true));
  };
  useEffect(initialize, []);
  const leaveSetup = state.credentialsConfigured ? () => setSetup(false) : undefined;
  return (
    <>
      <SecureRequestModal />
      {!state.started && initFailed ? (
        <View accessibilityLiveRegion="polite" style={{ padding: 24, gap: 12 }}>
          <Text accessibilityRole="header" style={ui.heading}>
            Could not start
          </Text>
          <Text style={ui.text}>
            The app could not open its storage on this phone. Check that the phone has free space,
            then try again. If it keeps failing, restart the app.
          </Text>
          <Button label="Try again" onPress={initialize} />
        </View>
      ) : !state.started ? (
        <View
          style={{
            flex: 1,
            backgroundColor: colors.bg,
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
          }}
        >
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={ui.muted}>Loading Hermes…</Text>
        </View>
      ) : !state.credentialsConfigured || setup ? (
        <ErrorBoundary
          name="Setup"
          leave={leaveSetup && { label: "Back to chats", onPress: leaveSetup }}
        >
          <SetupScreen onDone={() => setSetup(false)} onCancel={leaveSetup} />
        </ErrorBoundary>
      ) : (
        <>
          <View
            importantForAccessibility={state.activeSessionId ? "no-hide-descendants" : "auto"}
            aria-hidden={!!state.activeSessionId}
            style={{ flex: 1, display: state.activeSessionId ? "none" : "flex" }}
          >
            <ErrorBoundary name="Home">
              <HomeScreen onSetup={() => setSetup(true)} />
            </ErrorBoundary>
          </View>
          {state.activeSessionId ? (
            <ErrorBoundary name="This chat" leave={LEAVE_CHAT} resetKey={state.activeSessionId}>
              <ChatScreen onSetup={() => setSetup(true)} />
            </ErrorBoundary>
          ) : null}
        </>
      )}
      <ErrorBoundary name="Sharing">
        <IncomingShareSheet
          enabled={state.started && state.credentialsConfigured && !setup && !state.secureRequested}
        />
      </ErrorBoundary>
      <FrictionReportSheet
        visible={frictionScreen !== null}
        screenId={frictionScreen ?? "home"}
        onClose={() => setFrictionScreen(null)}
      />
    </>
  );
}
