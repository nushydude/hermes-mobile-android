import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useNtfyState } from "../ntfyClient";
import { useSavedPrompts } from "../savedPrompts";
import type { UnsentWork } from "../state/unsentWork";
import { colors } from "../theme";
import { placeVisitsNative } from "./placeVisitsNative";
import { Sheet } from "./Sheet";
import { Button, ui } from "./UI";
import { describeError } from "./describeError";

export const gatewayHost = (origin: string) => {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
};

/** Says what is lost with a gateway, and asks before it is erased or replaced. */
export function EraseGatewaySheet({
  origin,
  connected,
  replacement,
  unsent,
  unfinished = false,
  onErase,
  onKeep,
  onClose,
}: {
  origin: string;
  /** The phone is still connected to it. */
  connected: boolean;
  /** The gateway that takes its place. */
  replacement?: string;
  unsent: UnsentWork[];
  /** Something else that is not finished keeps the phone from leaving the gateway. */
  unfinished?: boolean;
  onErase: () => Promise<unknown>;
  /** Connects to the replacement and leaves the saved data on the phone. */
  onKeep?: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [places, setPlaces] = useState(false);
  const alerts = useNtfyState().configured;
  const prompts = useSavedPrompts();
  const host = gatewayHost(origin);
  useEffect(() => {
    let live = true;
    void placeVisitsNative
      ?.status()
      .then((status) => {
        if (live) setPlaces(status.paired);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
      onClose();
    } catch (e) {
      setError(describeError(e, "Try again."));
      setBusy(false);
    }
  }
  return (
    <Sheet
      visible
      title={
        replacement ? `Replace ${host}?` : connected ? "Disconnect and erase?" : `Erase ${host}?`
      }
      onClose={onClose}
      closeDisabled={busy}
    >
      <ScrollView
        style={{ flexGrow: 0, flexShrink: 1 }}
        contentContainerStyle={{ padding: 24, paddingTop: 8, gap: 14 }}
      >
        {replacement && (
          <Text style={ui.text}>
            You are about to connect to {gatewayHost(replacement)}. Erase what this phone keeps of{" "}
            {host}, or keep it for when you connect to it again.
          </Text>
        )}
        <Text style={ui.text}>
          Erasing removes {host} from this phone: {connected && "its access token, "}saved chats,
          drafts, task results and alerts. The chats stay on your PC
          {connected ? ", and the token keeps working for anyone who has it" : ""}.
        </Text>
        {connected && alerts && (
          <Text style={ui.text}>
            It also removes your PC alerts subscription. You can add that again in Settings.
          </Text>
        )}
        {prompts.length > 0 && (
          <Text style={ui.text}>
            Your saved prompts stay, because they belong to the phone. Delete them in a chat: +,
            Saved prompt.
          </Text>
        )}
        {connected && !replacement && places && (
          <Text style={ui.text}>
            Place visits are paired with Home Dashboard and keep recording. To stop them, first go
            to Settings, Place visits.
          </Text>
        )}
        {unsent.length > 0 && (
          <View style={{ gap: 10 }}>
            <Text style={[ui.text, { color: colors.warning, fontWeight: "700" }]}>
              Not sent. Erasing deletes this for good:
            </Text>
            {unsent.map((chat) => (
              <View key={chat.sessionId} style={{ gap: 2 }}>
                <Text numberOfLines={1} style={[ui.text, { fontWeight: "600" }]}>
                  {chat.title}
                </Text>
                {chat.items.map((item, index) => (
                  <Text key={index} numberOfLines={3} style={ui.muted}>
                    {item}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        )}
        {!!error && (
          <Text accessibilityLiveRegion="assertive" style={[ui.text, { color: colors.danger }]}>
            {error}
          </Text>
        )}
        <Button
          label={
            busy
              ? "Working…"
              : replacement
                ? "Erase and connect"
                : connected
                  ? "Disconnect and erase"
                  : "Erase"
          }
          disabled={busy}
          onPress={() => void run(onErase)}
        />
        {onKeep && (
          <>
            <Button
              label="Keep and connect"
              secondary
              disabled={busy || unsent.length > 0 || unfinished}
              onPress={() => void run(onKeep)}
            />
            {(unsent.length > 0 || unfinished) && (
              <Text style={ui.muted}>
                {unsent.length > 0
                  ? "To keep it, first send or discard what was not sent."
                  : "To keep it, first let the replies that are running finish, and clear drafts that hold only spaces."}
              </Text>
            )}
          </>
        )}
        <Button label="Cancel" secondary disabled={busy} onPress={onClose} />
      </ScrollView>
    </Sheet>
  );
}
