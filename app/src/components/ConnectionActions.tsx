import { Pressable, Text } from "react-native";
import type { ConnectionState } from "@hermes-mobile/protocol";
import { appManager } from "../state";
import { colors } from "../theme";
import { connectionNeedsSetup } from "./status";

const button = {
  minWidth: 48,
  minHeight: 48,
  justifyContent: "center",
  alignItems: "center",
} as const;

/** What the owner can do while the gateway is not connected. */
export function ConnectionActions({
  connection,
  onSetup,
}: {
  connection: ConnectionState;
  onSetup: () => void;
}) {
  if (connection === "ready") return null;
  return (
    <>
      {connectionNeedsSetup(connection) && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open connection setup"
          onPress={onSetup}
          style={button}
        >
          <Text style={{ color: colors.accent, fontWeight: "700" }}>Set up</Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry connection"
        onPress={() => void appManager.retryConnection()}
        style={button}
      >
        <Text style={{ color: colors.accent, fontWeight: "700" }}>Retry</Text>
      </Pressable>
    </>
  );
}
