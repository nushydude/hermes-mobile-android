import { Pressable, StyleSheet, Text } from "react-native";
import { appManager, useAppStore } from "../state";
import { useFleetStore } from "../state/fleetStore";
import { colors } from "../theme";
import { attentionItems } from "./attentionItems";
import { singleTap } from "./tapGuard";
import { TimeLeft, useTimeLeft } from "./TimeLeft";

/** The most urgent request of another chat, for after the last one in this chat is answered. */
export function NextRequest({ sessionId }: { sessionId: string }) {
  const { pendingApprovals } = useFleetStore();
  const next = useAppStore((state) => {
    const [item, ...others] = attentionItems({
      chats: state.chats,
      sessions: state.sessions,
      pendingTitles: state.pendingSessionTitles,
      approvals: pendingApprovals,
    }).filter((item) => item.sessionId !== sessionId);
    return {
      sessionId: item?.sessionId,
      title: item?.sessionTitle,
      expiresAt: item?.expiresAt,
      others: others.length,
    };
  });
  const left = useTimeLeft(next.expiresAt);
  if (!next.sessionId) return null;
  const waiting = `Next request: ${next.title}`;
  const more = next.others ? ` · ${next.others} more` : "";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${waiting}${more}. ${left ? `${left.text}. ` : ""}Open chat`}
      onPress={singleTap(() => void appManager.openSession(next.sessionId!).catch(() => {}))}
      style={({ pressed }) => [styles.strip, pressed && styles.pressed]}
    >
      {/* Not the whole strip, which would be read again each time that the time left changes. */}
      <Text numberOfLines={2} accessibilityLiveRegion="polite" style={styles.text}>
        {waiting}
        {more} · Open →
      </Text>
      <TimeLeft expiresAt={next.expiresAt} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  strip: {
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: colors.warningSurface,
  },
  text: { color: colors.warning, textAlign: "center" },
  pressed: { opacity: 0.72 },
});
