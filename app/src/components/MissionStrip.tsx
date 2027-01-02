import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import { TimeLeft } from "./TimeLeft";

export interface MissionStripProps {
  runningCount: number;
  subagentCount: number;
  processCount: number;
  attentionCount: number;
  /** When the most urgent request stops waiting. */
  nextExpiresAt?: number;
  delegationPaused: boolean;
  refreshing: boolean;
  connected: boolean;
  onOpenAttention: () => void;
  onTogglePause: () => void;
  onRefresh: () => void;
  onOpenOps?: () => void;
  onOpenBriefing?: () => void;
}

const DANGER_SURFACE = "#331E21";

function StatusPill({
  label,
  count,
  surfaceColor,
  tintColor,
  borderColor,
}: {
  label: string;
  count: number;
  surfaceColor: string;
  tintColor: string;
  borderColor?: string;
}) {
  return (
    <View
      accessibilityLabel={`${label}: ${count}`}
      style={[
        styles.pill,
        {
          backgroundColor: surfaceColor,
          borderColor: borderColor ?? "transparent",
        },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: tintColor }]} />
      <Text style={[styles.pillCount, { color: tintColor }]}>{count}</Text>
      <Text style={[styles.pillLabel, { color: tintColor }]}>{label}</Text>
    </View>
  );
}

export function MissionStrip({
  runningCount,
  subagentCount,
  processCount,
  attentionCount,
  nextExpiresAt,
  delegationPaused,
  refreshing,
  connected,
  onOpenAttention,
  onTogglePause,
  onRefresh,
  onOpenOps,
  onOpenBriefing,
}: MissionStripProps) {
  const hasAttention = attentionCount > 0;

  return (
    <View style={[styles.card, !connected && styles.cardDisconnected]}>
      <View style={styles.pillsRow}>
        <StatusPill
          label="Running"
          count={runningCount}
          surfaceColor={colors.accentSurface}
          tintColor={colors.accent}
        />
        <StatusPill
          label="Subagents"
          count={subagentCount}
          surfaceColor={colors.lavenderSurface}
          tintColor={colors.lavender}
        />
        <StatusPill
          label="Processes"
          count={processCount}
          surfaceColor={colors.peachSurface}
          tintColor={colors.peach}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Needs you: ${attentionCount}. Open attention inbox`}
          onPress={onOpenAttention}
          style={({ pressed }) => [styles.pillTarget, pressed && styles.pressed]}
        >
          <View
            style={[
              styles.pill,
              hasAttention ? styles.attentionPillActive : styles.attentionPillIdle,
            ]}
          >
            <Ionicons
              name={hasAttention ? "alert-circle" : "checkmark-circle-outline"}
              size={13}
              color={hasAttention ? colors.warning : colors.muted}
            />
            <Text
              style={[styles.pillCount, { color: hasAttention ? colors.warning : colors.muted }]}
            >
              {attentionCount}
            </Text>
            <Text
              style={[styles.pillLabel, { color: hasAttention ? colors.warning : colors.muted }]}
            >
              Needs you
            </Text>
          </View>
        </Pressable>
      </View>
      <TimeLeft expiresAt={nextExpiresAt} label="Next request" />

      <View style={styles.actionsRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            delegationPaused ? "Spawning paused. Tap to resume spawning" : "Pause spawning"
          }
          accessibilityState={{ selected: delegationPaused }}
          onPress={onTogglePause}
          style={({ pressed }) => [
            styles.actionButton,
            delegationPaused ? styles.pauseButtonActive : styles.actionButtonDefault,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            name={delegationPaused ? "play-outline" : "pause-outline"}
            size={14}
            color={delegationPaused ? colors.danger : colors.text}
          />
          <Text style={[styles.actionButtonText, delegationPaused && styles.pauseButtonTextActive]}>
            {delegationPaused ? "Spawning paused" : "Pause spawning"}
          </Text>
        </Pressable>

        {onOpenOps ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Ops"
            onPress={onOpenOps}
            style={({ pressed }) => [
              styles.actionButton,
              styles.actionButtonDefault,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="pulse-outline" size={14} color={colors.accent} />
            <Text style={styles.actionButtonText}>Ops</Text>
          </Pressable>
        ) : null}

        {onOpenBriefing ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open catch-up briefing"
            onPress={onOpenBriefing}
            style={({ pressed }) => [
              styles.actionButton,
              styles.briefButton,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="sparkles-outline" size={14} color={colors.accent} />
            <Text style={styles.briefButtonText}>Brief me</Text>
          </Pressable>
        ) : null}

        <View style={styles.spacer} />

        {!connected ? (
          <Text style={styles.offlineTag} accessibilityLabel="Gateway offline">
            Offline
          </Text>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={refreshing ? "Refreshing mission status" : "Refresh mission status"}
          accessibilityState={{ busy: refreshing, disabled: refreshing }}
          disabled={refreshing}
          onPress={onRefresh}
          style={({ pressed }) => [
            styles.refreshButton,
            pressed && styles.pressed,
            refreshing && styles.refreshingButton,
          ]}
        >
          {refreshing ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <Ionicons name="refresh" size={16} color={colors.muted} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  cardDisconnected: {
    opacity: 0.85,
  },
  pillsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  /** The pill looks as small as the others, but can be touched like a button. */
  pillTarget: {
    minHeight: 48,
    justifyContent: "center",
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  pillCount: {
    fontSize: 12,
    fontWeight: "700",
  },
  pillLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  attentionPillActive: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
  },
  attentionPillIdle: {
    backgroundColor: colors.raised,
    borderColor: colors.border,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 48,
    paddingHorizontal: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  actionButtonDefault: {
    backgroundColor: colors.raised,
    borderColor: colors.border,
  },
  pauseButtonActive: {
    backgroundColor: DANGER_SURFACE,
    borderColor: colors.danger,
  },
  actionButtonText: {
    color: colors.text,
    fontSize: 12.5,
    fontWeight: "600",
  },
  pauseButtonTextActive: {
    color: colors.danger,
    fontWeight: "700",
  },
  briefButton: {
    backgroundColor: colors.lavenderSurface,
    borderColor: colors.lavender,
    borderRadius: 999,
  },
  briefButtonText: {
    color: colors.lavender,
    fontSize: 12.5,
    fontWeight: "700",
  },
  spacer: {
    flex: 1,
  },
  offlineTag: {
    color: colors.muted,
    fontSize: 11.5,
    fontWeight: "600",
  },
  refreshButton: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.raised,
    borderColor: colors.border,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  refreshingButton: {
    opacity: 0.75,
  },
  pressed: {
    opacity: 0.72,
  },
});
