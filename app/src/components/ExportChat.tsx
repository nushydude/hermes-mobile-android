import { useEffect, useRef, useState } from "react";
import { Switch, Text, View } from "react-native";
import { exportChat } from "../sharing/exportChat";
import { colors } from "../theme";
import { describeError } from "./describeError";
import { Button, ui } from "./UI";

const REDACT = "Replace passwords and keys";

export function ExportChat({ sessionId, title }: { sessionId: string; title: string }) {
  const [redact, setRedact] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const share = () => {
    if (busy) return;
    setBusy(true);
    setError("");
    exportChat(sessionId, title, { redact, wanted: () => shown.current })
      .catch((e: unknown) => setError(describeError(e)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <Text style={ui.label}>Share this chat</Text>
      <Text style={ui.muted}>
        Makes a text file of the messages and the output of commands. If Hermes compressed this
        chat, the beginning can be missing.
      </Text>
      <View style={[ui.row, { justifyContent: "space-between" }]}>
        <Text style={[ui.text, { flex: 1 }]}>{REDACT}</Text>
        <Switch
          accessibilityLabel={REDACT}
          style={ui.switch}
          value={redact}
          onValueChange={setRedact}
        />
      </View>
      <Text style={[ui.muted, !redact && { color: colors.warning }]}>
        {redact
          ? "Hermes replaces what it recognizes. Other private details stay, so check the file."
          : "Passwords and keys from this chat will be in the file."}
      </Text>
      <Button
        label={busy ? "Making the file…" : "Share as a file"}
        secondary
        disabled={busy}
        onPress={share}
      />
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      )}
    </>
  );
}
