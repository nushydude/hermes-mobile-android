import { useEffect, useState } from "react";
import { Text } from "react-native";
import { useNtfyState } from "../ntfyClient";
import { colors } from "../theme";
import { Button, Card, ui } from "./UI";

/** The phone tries again by itself, so a short outage needs no words. */
const PATIENCE_MS = 2 * 60_000;
/** After a time without network, Hermes can be back a moment before the alerts. */
const RECONNECT_MS = 30_000;
const TITLE = "PC alerts are not arriving";

/**
 * Says on Home that the ntfy server on the PC cannot be reached although Hermes can. Nothing restarts
 * that server, and its alerts would be missing without a word.
 */
export function PcAlertsNotice({ connected, onOpen }: { connected: boolean; onOpen: () => void }) {
  const { failingSince, errorMessage } = useNtfyState();
  const since = connected ? failingSince : null;
  const [down, setDown] = useState(false);
  const [dismissed, setDismissed] = useState<number | null>(null);
  useEffect(() => {
    if (since === null) return;
    const left = since + PATIENCE_MS - Date.now();
    // The clock of the phone can have moved since then.
    const wait = Math.min(PATIENCE_MS, Math.max(RECONNECT_MS, left));
    const timer = setTimeout(() => setDown(true), wait);
    return () => {
      clearTimeout(timer);
      setDown(false);
    };
  }, [since]);
  if (!down || since === dismissed) return null;
  return (
    <Card style={{ gap: 6 }}>
      <Text
        accessibilityRole="header"
        style={[ui.text, { color: colors.warning, fontWeight: "700" }]}
      >
        {TITLE}
      </Text>
      <Text style={ui.muted}>
        {errorMessage ??
          "This phone reaches Hermes, but not the ntfy server on the PC. Check that Tailscale is on here. Then run start-ntfy.ps1 on the PC, or doctor.py to see what is wrong."}
      </Text>
      <Button label="Open connection settings" about={TITLE} onPress={onOpen} />
      <Button label="Dismiss" about={TITLE} secondary onPress={() => setDismissed(since)} />
    </Card>
  );
}
