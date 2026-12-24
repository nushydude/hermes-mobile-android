import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { ui } from "./src/components/UI";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { appManager, useAppStore } from "./src/state";
import { colors } from "./src/theme";
import { SetupScreen } from "./src/screens/SetupScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { setupNotifications } from "./src/notifications";
import { startConnectionGrace } from "./src/components/useConnectionGrace";
import { ChatScreen } from "./src/screens/ChatScreen";
import { SecureRequestModal } from "./src/components/SecureRequestModal";
import { IncomingShareSheet } from "./src/sharing/IncomingShareSheet";
export default function App() {
  const state = useAppStore((s) => ({
    credentialsConfigured: s.credentialsConfigured,
    activeSessionId: s.activeSessionId,
    secureRequested: !!s.secureRequest,
  }));
  const [setup, setSetup] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  useEffect(() => {
    startConnectionGrace();
  }, []);
  useEffect(() => setupNotifications(), []);
  useEffect(() => {
    void appManager
      .initialize()
      .catch(() => setInitError("Unable to open local storage. Restart the app and try again."))
      .finally(() => setInitialized(true));
  }, []);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="light" />
        {initError ? (
          <View style={{ padding: 24, gap: 12 }}>
            <Text style={ui.heading}>Could not start</Text>
            <Text style={ui.text}>{initError}</Text>
          </View>
        ) : !initialized ? (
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
          <SetupScreen
            onDone={() => setSetup(false)}
            onCancel={state.credentialsConfigured ? () => setSetup(false) : undefined}
          />
        ) : (
          <>
            <View
              importantForAccessibility={state.activeSessionId ? "no-hide-descendants" : "auto"}
              aria-hidden={!!state.activeSessionId}
              style={{ flex: 1, display: state.activeSessionId ? "none" : "flex" }}
            >
              <HomeScreen onSetup={() => setSetup(true)} />
            </View>
            {state.activeSessionId ? <ChatScreen onSetup={() => setSetup(true)} /> : null}
          </>
        )}
        <IncomingShareSheet
          enabled={initialized && state.credentialsConfigured && !setup && !state.secureRequested}
        />
        <SecureRequestModal />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
