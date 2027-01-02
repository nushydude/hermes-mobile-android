import { useEffect, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { safeAreaKeyboardOffset } from "../components/keyboardOffset";
import { connectGateway, eraseGateway } from "../gatewayErasure";
import { appManager, useAppStore } from "../state";
import type { UnsentWork } from "../state/unsentWork";
import { colors } from "../theme";
import { EraseGatewaySheet, gatewayHost } from "../components/EraseGatewaySheet";
import { allowCamera, QrScanner } from "../components/QrScanner";
import { readSetupCode } from "../components/setupCode";
import { Button, Card, ui } from "../components/UI";
import { useBack } from "../components/useBack";
import { describeError } from "../components/describeError";

type Leaving = {
  origin: string;
  unsent: UnsentWork[];
  replacement?: { baseUrl: string; token: string };
};

export function SetupScreen({ onDone, onCancel }: { onDone?: () => void; onCancel?: () => void }) {
  const insets = useSafeAreaInsets();
  const busyRef = useRef(false);
  const [scanning, setScanning] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const configured = useAppStore((state) => state.credentialsConfigured);
  const current = configured ? appManager.getConfiguredOrigin() : "";
  const unfinished = useAppStore(() => appManager.hasUnfinishedWork());
  const [others, setOthers] = useState<Array<{ origin: string; unsent: UnsentWork[] }>>([]);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const loadOthers = () =>
    appManager.savedGateways().then(setOthers, () => {
      // The connection still works without this list.
    });
  useEffect(() => void loadOthers(), []);
  useBack(!!onCancel, () => {
    if (!busy) onCancel?.();
  });
  useBack(scanning, () => setScanning(false));
  async function configure(url: string, secret: string) {
    if (busyRef.current) return;
    const trimmed = url.trim();
    if (!trimmed.startsWith("https://") || !secret) {
      Alert.alert(
        "Check connection details",
        "Enter an HTTPS address and a token, or scan the setup QR code.",
      );
      return;
    }
    const next = { baseUrl: trimmed, token: secret };
    // An address that cannot be read keeps its own text here, and `configure` refuses it.
    if (current && gatewayHost(trimmed) !== gatewayHost(current)) {
      setLeaving({ origin: current, unsent: appManager.unsentWork(), replacement: next });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await connectGateway(next);
      setToken("");
      onDone?.();
    } catch (e) {
      Alert.alert(
        "Connection failed",
        describeError(e, "Check Tailscale and that the PC is awake."),
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function replace(next: { baseUrl: string; token: string }, erase: boolean) {
    const problem = await connectGateway(next, erase);
    setToken("");
    onDone?.();
    if (problem) Alert.alert("Connected, but the old gateway remains", problem);
  }
  async function scan() {
    if (busyRef.current) return;
    if (await allowCamera()) setScanning(true);
    else Alert.alert("Camera permission needed", "Allow camera access to scan the setup code.");
  }
  function scanned(data: string) {
    setScanning(false);
    const code = readSetupCode(data);
    if (!code) {
      Alert.alert("Invalid setup code", "Scan a Hermes Mobile version 1 setup code.");
      return;
    }
    const host = gatewayHost(code.baseUrl);
    const connect = () => void configure(code.baseUrl, code.token);
    // To replace another gateway, `configure` names the new one and asks.
    if (current && host !== gatewayHost(current)) connect();
    else
      Alert.alert(
        "Connect to this PC?",
        // Android cuts off a long title, and with it the end of the address.
        `${host}\n\nYour messages will go to this address. Continue only if it is your own PC.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Connect", onPress: connect },
        ],
      );
  }
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior="padding"
      keyboardVerticalOffset={safeAreaKeyboardOffset(insets.top)}
    >
      <ScrollView
        contentContainerStyle={{
          padding: 24,
          gap: 20,
          flexGrow: 1,
          justifyContent: "center",
        }}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={ui.label}>HERMES MOBILE</Text>
        <Text style={ui.heading}>Bring your chats with you.</Text>
        <Text style={[ui.text, { color: colors.muted, lineHeight: 23 }]}>
          Connect securely to your Hermes gateway over Tailscale. Scan the setup code from your PC
          to get started.
        </Text>
        {scanning ? (
          <Card>
            <QrScanner
              onCode={scanned}
              onFail={() => {
                setScanning(false);
                Alert.alert("Could not open the camera", "Close other apps that use it.");
              }}
              onCancel={() => setScanning(false)}
            />
          </Card>
        ) : (
          <Button
            label={busy ? "Connecting…" : "Scan setup QR code"}
            disabled={busy}
            onPress={() => void scan()}
          />
        )}
        <Card>
          <Text style={[ui.text, { fontWeight: "700" }]}>Or enter details manually</Text>
          <TextInput
            editable={!busy}
            accessibilityLabel="Gateway HTTPS address"
            value={baseUrl}
            onChangeText={setBaseUrl}
            placeholder="https://your-pc:9120"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={ui.input}
          />
          <TextInput
            editable={!busy}
            accessibilityLabel="Gateway token"
            value={token}
            onChangeText={setToken}
            placeholder="Token"
            placeholderTextColor={colors.muted}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            style={ui.input}
          />
          <Button
            label="Test connection"
            secondary
            disabled={busy}
            onPress={() => void configure(baseUrl, token)}
          />
        </Card>
        {!!current && (
          <Card>
            <Text style={[ui.text, { fontWeight: "700" }]}>
              Connected to {gatewayHost(current)}
            </Text>
            <Button
              label="Disconnect and erase…"
              secondary
              disabled={busy}
              onPress={() => setLeaving({ origin: current, unsent: appManager.unsentWork() })}
            />
          </Card>
        )}
        {others.length > 0 && (
          <Card>
            <Text style={[ui.text, { fontWeight: "700" }]}>Saved from other gateways</Text>
            <Text style={ui.muted}>
              This phone still keeps chats from these. They come back when you connect again.
            </Text>
            {others.map((other) => (
              <View key={other.origin} style={ui.row}>
                <Text style={[ui.text, { flex: 1 }]}>{gatewayHost(other.origin)}</Text>
                <Button
                  label="Erase"
                  about={gatewayHost(other.origin)}
                  secondary
                  disabled={busy}
                  onPress={() => setLeaving(other)}
                />
              </View>
            ))}
          </Card>
        )}
        {onCancel && <Button label="Back" secondary disabled={busy} onPress={onCancel} />}
        <Text style={ui.muted}>Your token is stored securely on this device.</Text>
      </ScrollView>
      {leaving && (
        <EraseGatewaySheet
          origin={leaving.origin}
          connected={leaving.origin === current}
          replacement={leaving.replacement?.baseUrl}
          unsent={leaving.unsent}
          unfinished={unfinished}
          onErase={
            leaving.replacement
              ? () => replace(leaving.replacement!, true)
              : () => eraseGateway(leaving.origin).finally(loadOthers)
          }
          onKeep={leaving.replacement && (() => replace(leaving.replacement!, false))}
          onClose={() => setLeaving(null)}
        />
      )}
    </KeyboardAvoidingView>
  );
}
