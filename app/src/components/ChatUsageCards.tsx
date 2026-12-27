import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { appManager } from "../state";
import { describeUsage } from "../state/chatUsage";
import { opsStore, type OpsState } from "../state/opsStore";
import { colors } from "../theme";
import { singleTap } from "./tapGuard";
import { Button, Card } from "./UI";

const SHOWN = 10;

/** Which chats and projects used the most, as far as Hermes can tell. */
export function ChatUsageCards({ ops }: { ops: OpsState }) {
  const { chatUsage: usage, chatUsageError: error } = ops;
  // Taken when these rows are drawn: a tap must not open a chat of another gateway.
  const epoch = appManager.getEndpointEpoch();
  if (ops.chatUsageUnsupported) return null;
  const projects = usage?.projects.slice(0, SHOWN) ?? [];

  return (
    <>
      <Card style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>
          Most used chats
        </Text>
        {error && (
          <>
            <Text style={styles.error}>Could not load usage by chat. {error}</Text>
            <Button
              label="Try again"
              disabled={ops.chatUsageLoading}
              onPress={() => void opsStore.refreshChatUsage(epoch)}
            />
          </>
        )}
        {!usage && !error && <Text style={styles.note}>Adding up your recent chats…</Text>}
        {usage && (
          <>
            <Text style={styles.note}>
              {usage.chats.length
                ? `Your ${usage.counted === 1 ? "most recent chat" : `${usage.counted} most recent chats`} used ${describeUsage(usage.total, " and ")}.`
                : "No chat has used any tokens yet."}
            </Text>
            {usage.chats.slice(0, SHOWN).map((chat) => (
              <Pressable
                key={chat.id}
                accessibilityRole="button"
                accessibilityLabel={`Open ${chat.title}, ${describeUsage(chat)}`}
                onPress={singleTap(
                  () => void appManager.openKnownSession(chat.id, epoch).catch(() => {}),
                )}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <View style={styles.copy}>
                  <Text style={styles.name} numberOfLines={2}>
                    {chat.title}
                  </Text>
                  <Text style={styles.note}>
                    {[describeUsage(chat), chat.model].filter(Boolean).join(" · ")}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            ))}
            <Text style={styles.note}>
              Scheduled jobs, subagents, archived chats and chats from messaging apps are not
              counted.
              {usage.total.estimated ? " Costs can be estimates by Hermes." : ""}
              {usage.total.partial
                ? ' "At least" means that Hermes compressed a chat: it then reports only what the first part used.'
                : ""}
            </Text>
          </>
        )}
      </Card>
      {projects.length > 1 && (
        <Card style={styles.card}>
          <Text accessibilityRole="header" style={styles.title}>
            Most used projects
          </Text>
          {projects.map((project) => (
            <View key={project.id} style={styles.copy}>
              <Text style={styles.name} numberOfLines={2}>
                {project.name}
              </Text>
              <Text style={styles.note}>
                {describeUsage(project)} · {project.chats} {project.chats === 1 ? "chat" : "chats"}
              </Text>
            </View>
          ))}
        </Card>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  title: { color: colors.text, fontSize: 17, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48 },
  copy: { flex: 1, gap: 2 },
  name: { color: colors.text, fontSize: 15 },
  note: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  error: { color: colors.danger, fontSize: 13, lineHeight: 18 },
  pressed: { opacity: 0.6 },
});
