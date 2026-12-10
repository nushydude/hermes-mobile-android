import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Button, Card, ui } from "./src/components/UI";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { appManager, useAppStore } from "./src/state";
import { colors } from "./src/theme";
import { SetupScreen } from "./src/screens/SetupScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { setupNotifications } from "./src/notifications";
import { startConnectionGrace } from "./src/components/useConnectionGrace";
import { ChatScreen } from "./src/screens/ChatScreen";
import { IncomingShareSheet } from "./src/sharing/IncomingShareSheet";
export default function App() {
  const state = useAppStore((s) => ({
    credentialsConfigured: s.credentialsConfigured,
    activeSessionId: s.activeSessionId,
    secureRequest: s.secureRequest,
  }));
  const [secure, setSecure] = useState<{ request: typeof state.secureRequest; value: string }>({
    request: null,
    value: "",
  });
  const [setup, setSetup] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  useEffect(() => {
    startConnectionGrace();
  }, []);
  useEffect(() => setupNotifications(), []);
  useEffect(() => {
    setSecure((current) =>
      current.request === state.secureRequest
        ? current
        : { request: state.secureRequest, value: "" },
    );
  }, [state.secureRequest]);
  useEffect(() => {
    void appManager
      .initialize()
      .catch(() => setInitError("Unable to open local storage. Restart the app and try again."))
      .finally(() => setInitialized(true));
  }, []);
  const isVaultCode = state.secureRequest?.method === "vault.code";
  const vaultSite =
    isVaultCode && typeof state.secureRequest?.params?.site === "string"
      ? state.secureRequest.params.site.trim()
      : "";
  const vaultHint =
    isVaultCode && typeof state.secureRequest?.params?.hint === "string"
      ? state.secureRequest.params.hint.trim()
      : "";
  const secureHeading =
    state.secureRequest?.method === "vault.code"
      ? "2FA code required"
      : state.secureRequest?.method === "sudo"
        ? "Password required"
        : "Secret required";
  const secureSubtitle = isVaultCode
    ? [vaultSite ? `Site: ${vaultSite}` : "", vaultHint].filter(Boolean).join("\n") ||
      "Enter the one-time code requested by Hermes."
    : "Enter the requested value securely.";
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
            {state.activeSessionId ? <ChatScreen /> : null}
          </>
        )}
        <IncomingShareSheet
          enabled={initialized && state.credentialsConfigured && !setup && !state.secureRequest}
        />
        <Modal
          visible={!!state.secureRequest}
          transparent
          animationType="slide"
          onRequestClose={() => {
            if (state.secureRequest) appManager.cancelSecret(state.secureRequest);
          }}
        >
          <View
            style={{
              flex: 1,
              justifyContent: "center",
              padding: 24,
              backgroundColor: "#000b",
            }}
          >
            <Card>
              <Text style={[ui.text, { fontWeight: "700" }]}>{secureHeading}</Text>
              <Text style={ui.muted}>{secureSubtitle}</Text>
              <TextInput
                accessibilityLabel={isVaultCode ? "2FA code" : "Secure value"}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete={isVaultCode ? "one-time-code" : undefined}
                keyboardType="default"
                secureTextEntry={!isVaultCode}
                value={secure.request === state.secureRequest ? secure.value : ""}
                onChangeText={(value) => {
                  if (
                    state.secureRequest &&
                    appManager.getState().secureRequest === state.secureRequest
                  )
                    setSecure({ request: state.secureRequest, value });
                }}
                style={ui.input}
              />
              {isVaultCode ? (
                <Button
                  label="Paste code"
                  secondary
                  onPress={() => {
                    const currentRequest = state.secureRequest;
                    if (!currentRequest) return;
                    void Clipboard.getStringAsync()
                      .then((clip) => {
                        const trimmed = clip.trim();
                        if (trimmed && appManager.getState().secureRequest === currentRequest) {
                          setSecure({ request: currentRequest, value: trimmed });
                        }
                      })
                      .catch(() => {});
                  }}
                />
              ) : null}
              <Button
                label="Cancel"
                onPress={() => {
                  if (state.secureRequest) appManager.cancelSecret(state.secureRequest);
                }}
              />
              <Button
                label="Submit"
                onPress={() => {
                  if (state.secureRequest)
                    appManager.answerSecret(
                      state.secureRequest,
                      secure.request === state.secureRequest ? secure.value : "",
                    );
                }}
              />
            </Card>
          </View>
        </Modal>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
