import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { HomeScreen } from "./src/screens/HomeScreen";
import { ChatScreen } from "./src/screens/ChatScreen";
import { SecureRequestModal } from "./src/components/SecureRequestModal";
import { AppLockCover, watchAppLock } from "./src/components/AppLockCover";
import { pressBack } from "./src/components/backStack";
import { PreviewAlert } from "./src/components/PreviewAlert";
import { ErrorBoundary, LEAVE_CHAT } from "./src/components/ErrorBoundary";
import { useAppStore } from "./src/state";
import { colors } from "./src/theme";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { SetupScreen } from "./src/screens/SetupScreen";
import { IncomingShareSheet } from "./src/sharing/IncomingShareSheet";
import { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";

// The Android Back button.
globalThis.addEventListener("hermes-fixture-back", pressBack);

const scenario = new URLSearchParams(globalThis.location?.search ?? "").get("scenario");

export default function App() {
  const active = useAppStore((state) => state.activeSessionId);
  const configured = useAppStore((state) => state.credentialsConfigured);
  const secureRequested = useAppStore((state) => !!state.secureRequest);
  const [places, setPlaces] = useState(scenario === "places");
  const [setup, setSetup] = useState(scenario === "setup");
  useEffect(() => watchAppLock(), []);
  const explainSetup = () =>
    Alert.alert("Connection setup is unavailable in this synthetic browser preview.");
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <Text style={{ color: colors.text, textAlign: "center", fontSize: 11, padding: 4 }}>
          Browser preview · synthetic data
        </Text>
        <AppLockCover>
          <SecureRequestModal />
          {setup ? (
            <SetupScreen
              onDone={() => setSetup(false)}
              onCancel={configured ? () => setSetup(false) : undefined}
            />
          ) : places ? (
            <SettingsScreen
              initialTab="places"
              onBack={() => setPlaces(false)}
              onSetup={explainSetup}
            />
          ) : (
            <>
              <View
                importantForAccessibility={active ? "no-hide-descendants" : "auto"}
                aria-hidden={!!active}
                style={{ flex: 1, display: active ? "none" : "flex" }}
              >
                <ErrorBoundary name="Home">
                  <HomeScreen onSetup={explainSetup} />
                </ErrorBoundary>
              </View>
              {active ? (
                <ErrorBoundary name="This chat" leave={LEAVE_CHAT} resetKey={active}>
                  <ChatScreen onSetup={explainSetup} />
                </ErrorBoundary>
              ) : null}
            </>
          )}
          <IncomingShareSheet enabled={configured && !setup && !secureRequested} />
        </AppLockCover>
        <PreviewAlert />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
