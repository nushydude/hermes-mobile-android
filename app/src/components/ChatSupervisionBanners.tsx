import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import type { ChatState } from "../types";
import { summarizeReviewCue } from "./reviewSummaryCue";

export type TodoItem = NonNullable<ChatState["todos"]>[number];
export type RiskAlertItem = NonNullable<ChatState["riskAlerts"]>[number];
export type BtwReplyItem = NonNullable<ChatState["btwReplies"]>[number];
export type ReviewSummaryItem = NonNullable<ChatState["reviewSummaries"]>[number];
export type MoaStatus = NonNullable<ChatState["moaStatus"]>;

const DANGER_SURFACE = "#331E21";
const DANGER_BADGE_BG = "#4D262B";

function normalizeTodoStatus(status: string): "completed" | "in_progress" | "pending" {
  const normalized = status.trim().toLowerCase();
  if (normalized === "completed" || normalized === "done" || normalized === "finished") {
    return "completed";
  }
  if (
    normalized === "in_progress" ||
    normalized === "in-progress" ||
    normalized === "active" ||
    normalized === "running"
  ) {
    return "in_progress";
  }
  return "pending";
}

function formatMoaStatus(moaStatus: MoaStatus): string {
  if (moaStatus.aggregating) {
    return "Aggregating responses…";
  }
  if (
    typeof moaStatus.completed === "number" &&
    typeof moaStatus.total === "number" &&
    moaStatus.total > 0
  ) {
    return `Synthesizing MoA · ${moaStatus.completed}/${moaStatus.total} references`;
  }
  if (moaStatus.phase && moaStatus.phase.trim()) {
    return `Synthesizing MoA · ${moaStatus.phase.trim()}`;
  }
  return "Synthesizing MoA…";
}

export function TodoProgressPill({ todos }: { todos?: ChatState["todos"] }) {
  const [expanded, setExpanded] = useState(false);

  if (!todos || todos.length === 0) return null;

  const completedCount = todos.filter(
    (item) => normalizeTodoStatus(item.status) === "completed",
  ).length;
  const activeItem = todos.find((item) => normalizeTodoStatus(item.status) === "in_progress");
  const allDone = completedCount === todos.length;

  const summaryLabel = activeItem
    ? `${completedCount}/${todos.length} tasks · ${activeItem.content}`
    : allDone
      ? `${completedCount}/${todos.length} tasks · All done`
      : `${completedCount}/${todos.length} tasks`;

  return (
    <View style={styles.todoContainer}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${summaryLabel}. ${expanded ? "Collapse" : "Expand"} task list`}
        onPress={() => setExpanded((prev) => !prev)}
        style={({ pressed }) => [styles.todoHeader, pressed && styles.pressed]}
      >
        <Ionicons
          name={allDone ? "checkmark-done-outline" : "list-outline"}
          size={16}
          color={allDone ? colors.accent : activeItem ? colors.peach : colors.accent}
        />
        <Text numberOfLines={1} style={styles.todoSummary}>
          {summaryLabel}
        </Text>
        <Text style={styles.todoChevron}>{expanded ? "▴" : "▾"}</Text>
      </Pressable>
      {expanded && (
        <ScrollView
          nestedScrollEnabled
          style={styles.todoListScroll}
          contentContainerStyle={styles.todoListContent}
        >
          {todos.map((item, index) => {
            const status = normalizeTodoStatus(item.status);
            return (
              <View key={item.id ?? `${index}-${item.content}`} style={styles.todoRow}>
                <View style={styles.todoIconWrap}>
                  {status === "completed" ? (
                    <Ionicons name="checkmark-circle" size={16} color={colors.accent} />
                  ) : status === "in_progress" ? (
                    <View style={styles.inProgressDot} />
                  ) : (
                    <Ionicons name="ellipse-outline" size={15} color={colors.muted} />
                  )}
                </View>
                <Text
                  style={[
                    styles.todoItemText,
                    status === "completed" && styles.todoItemCompleted,
                    status === "in_progress" && styles.todoItemActive,
                  ]}
                >
                  {item.content}
                </Text>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

export function MoaProgressPill({ moaStatus }: { moaStatus?: ChatState["moaStatus"] }) {
  if (!moaStatus) return null;

  const label = formatMoaStatus(moaStatus);

  return (
    <View accessibilityLiveRegion="polite" accessibilityLabel={label} style={styles.moaPill}>
      <ActivityIndicator size="small" color={colors.lavender} />
      <Text numberOfLines={1} style={styles.moaText}>
        {label}
      </Text>
    </View>
  );
}

export function RiskAlertBanner({
  riskAlerts,
  onDismiss,
}: {
  riskAlerts?: ChatState["riskAlerts"];
  onDismiss: (id: string) => void;
}) {
  if (!riskAlerts || riskAlerts.length === 0) return null;

  return (
    <View style={styles.stack}>
      {riskAlerts.map((alert) => (
        <View key={alert.id} accessibilityRole="alert" style={styles.riskCard}>
          <View style={styles.riskHeader}>
            <Ionicons name="warning-outline" size={18} color={colors.danger} />
            <Text numberOfLines={1} style={styles.riskToolName}>
              {alert.name}
            </Text>
            <View style={styles.riskLevelBadge}>
              <Text style={styles.riskLevelText}>{alert.risk.toUpperCase()}</Text>
            </View>
            <View
              style={[
                styles.redactedBadge,
                alert.redacted ? styles.redactedBadgeYes : styles.redactedBadgeNo,
              ]}
            >
              <Text
                style={[
                  styles.redactedText,
                  alert.redacted ? styles.redactedTextYes : styles.redactedTextNo,
                ]}
              >
                {alert.redacted ? "Redacted" : "Not redacted"}
              </Text>
            </View>
          </View>
          {alert.findings.length > 0 && (
            <View style={styles.findingsList}>
              {alert.findings.map((finding, idx) => (
                <View key={`${alert.id}-f-${idx}`} style={styles.findingRow}>
                  <Text style={styles.findingBullet}>•</Text>
                  <Text selectable style={styles.findingText}>
                    {finding}
                  </Text>
                </View>
              ))}
            </View>
          )}
          <View style={styles.cardFooter}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Dismiss risk alert for ${alert.name}`}
              onPress={() => onDismiss(alert.id)}
              style={({ pressed }) => [styles.riskDismissBtn, pressed && styles.pressed]}
            >
              <Text style={styles.riskDismissText}>Dismiss</Text>
            </Pressable>
          </View>
        </View>
      ))}
    </View>
  );
}

function BtwReplyCard({
  reply,
  onDismiss,
  onTop,
}: {
  reply: BtwReplyItem;
  onDismiss: (id: string) => void;
  onTop?: (top: number) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const isCommand = reply.kind === "command";
  const headerTitle = isCommand
    ? (reply.command ?? "Command")
    : reply.kind === "btw"
      ? "Side answer (/btw)"
      : "Background task";

  const handleCopy = async () => {
    try {
      await Clipboard.setStringAsync(reply.text);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures on restricted environments.
    }
  };

  return (
    <View
      accessibilityLiveRegion={isCommand ? "polite" : "none"}
      onLayout={onTop && ((event) => onTop(event.nativeEvent.layout.y))}
      style={styles.btwCard}
    >
      <View style={styles.btwHeader}>
        <Ionicons
          name={
            isCommand
              ? "terminal-outline"
              : reply.kind === "btw"
                ? "chatbubble-ellipses-outline"
                : "layers-outline"
          }
          size={15}
          color={colors.lavender}
        />
        <Text style={styles.btwTitle}>{headerTitle}</Text>
        {!reply.ok && (
          <View style={styles.btwErrorBadge}>
            <Text style={styles.btwErrorText}>Error</Text>
          </View>
        )}
      </View>
      <ScrollView nestedScrollEnabled style={styles.btwBodyScroll}>
        <Text selectable style={[styles.btwBody, isCommand && styles.commandBody]}>
          {reply.text || "(No output)"}
        </Text>
      </ScrollView>
      <View style={styles.cardFooter}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${copied ? "Copied" : "Copy"} ${headerTitle}`}
          onPress={() => {
            void handleCopy();
          }}
          style={({ pressed }) => [styles.btwActionBtn, pressed && styles.pressed]}
        >
          <Ionicons
            name={copied ? "checkmark" : "copy-outline"}
            size={14}
            color={copied ? colors.accent : colors.lavender}
          />
          <Text style={[styles.btwActionText, copied && styles.btwCopiedText]}>
            {copied ? "Copied" : "Copy"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Dismiss ${headerTitle}`}
          onPress={() => onDismiss(reply.id)}
          style={({ pressed }) => [styles.btwActionBtn, pressed && styles.pressed]}
        >
          <Text style={styles.btwActionText}>Dismiss</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function BtwReplyDrawer({
  btwReplies,
  onDismiss,
  onResultTop,
}: {
  btwReplies?: ChatState["btwReplies"];
  onDismiss: (id: string) => void;
  /** Where the result of a slash command starts, below the other replies. */
  onResultTop?: (top: number) => void;
}) {
  if (!btwReplies || btwReplies.length === 0) return null;

  return (
    <View style={styles.stack}>
      {btwReplies.map((reply) => (
        <BtwReplyCard
          key={reply.id}
          reply={reply}
          onDismiss={onDismiss}
          onTop={reply.kind === "command" ? onResultTop : undefined}
        />
      ))}
    </View>
  );
}

export function ReviewSummaryCard({
  reviewSummaries,
  onDismiss,
}: {
  reviewSummaries?: ChatState["reviewSummaries"];
  onDismiss?: (id?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const cue = summarizeReviewCue(reviewSummaries);
  const hasCue = cue !== null;

  useEffect(() => {
    if (!hasCue) setExpanded(false);
  }, [hasCue]);

  if (!cue) return null;

  return (
    <View style={styles.reviewCue}>
      <View style={styles.reviewCueBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={`${cue.label}. ${expanded ? "Hide" : "Show"} details`}
          onPress={() => setExpanded((prev) => !prev)}
          style={({ pressed }) => [styles.reviewCueToggle, pressed && styles.pressed]}
        >
          <Ionicons
            name={cue.hasSkillUpdate ? "sparkles-outline" : "document-text-outline"}
            size={14}
            color={colors.muted}
          />
          <Text numberOfLines={1} style={styles.reviewCueText}>
            {cue.label}
          </Text>
          <Text style={styles.reviewCueChevron}>{expanded ? "▴" : "▾"}</Text>
        </Pressable>
        {onDismiss && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              cue.hasSkillUpdate ? "Dismiss skill update notice" : "Dismiss turn review notice"
            }
            onPress={() => {
              setExpanded(false);
              onDismiss();
            }}
            style={({ pressed }) => [styles.reviewCueDismiss, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={16} color={colors.muted} />
          </Pressable>
        )}
      </View>
      {expanded && (
        <View style={styles.reviewDetailsList}>
          {cue.items.map((item) => (
            <View key={item.id} style={styles.reviewDetailRow}>
              <Text selectable style={styles.reviewDetailText}>
                {item.text}
              </Text>
              {onDismiss && cue.items.length > 1 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Dismiss ${item.text}`}
                  onPress={() => onDismiss(item.id)}
                  style={({ pressed }) => [styles.reviewDetailDismiss, pressed && styles.pressed]}
                >
                  <Ionicons name="close" size={14} color={colors.muted} />
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 8,
  },
  pressed: {
    opacity: 0.72,
  },
  todoContainer: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    overflow: "hidden",
  },
  todoHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 48,
  },
  todoSummary: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    fontWeight: "600",
  },
  todoChevron: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "700",
  },
  todoListScroll: {
    maxHeight: 200,
    borderTopColor: colors.border,
    borderTopWidth: 1,
  },
  todoListContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 7,
  },
  todoRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  todoIconWrap: {
    width: 18,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  inProgressDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.peach,
  },
  todoItemText: {
    flex: 1,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
  },
  todoItemCompleted: {
    color: colors.muted,
    textDecorationLine: "line-through",
    opacity: 0.8,
  },
  todoItemActive: {
    color: colors.text,
    fontWeight: "600",
  },
  moaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.lavenderSurface,
    borderColor: colors.lavender,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  moaText: {
    flex: 1,
    color: colors.lavender,
    fontSize: 13,
    fontWeight: "600",
  },
  riskCard: {
    backgroundColor: DANGER_SURFACE,
    borderColor: colors.danger,
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 12,
    gap: 8,
  },
  riskHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    flexWrap: "wrap",
  },
  riskToolName: {
    flex: 1,
    minWidth: 90,
    color: colors.text,
    fontSize: 14,
    fontWeight: "700",
  },
  riskLevelBadge: {
    backgroundColor: DANGER_BADGE_BG,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  riskLevelText: {
    color: colors.danger,
    fontSize: 11,
    fontWeight: "700",
  },
  redactedBadge: {
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderWidth: 1,
  },
  redactedBadgeYes: {
    backgroundColor: colors.peachSurface,
    borderColor: colors.peach,
  },
  redactedBadgeNo: {
    backgroundColor: DANGER_BADGE_BG,
    borderColor: colors.danger,
  },
  redactedText: {
    fontSize: 11,
    fontWeight: "600",
  },
  redactedTextYes: {
    color: colors.peach,
  },
  redactedTextNo: {
    color: colors.danger,
  },
  findingsList: {
    gap: 4,
    paddingLeft: 2,
  },
  findingRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
  },
  findingBullet: {
    color: colors.danger,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "700",
  },
  findingText: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
  },
  cardFooter: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 8,
  },
  riskDismissBtn: {
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: colors.raised,
    borderColor: colors.danger,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  riskDismissText: {
    color: colors.danger,
    fontSize: 12.5,
    fontWeight: "700",
  },
  btwCard: {
    backgroundColor: colors.lavenderSurface,
    borderColor: colors.lavender,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    gap: 8,
  },
  btwHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  btwTitle: {
    flex: 1,
    color: colors.lavender,
    fontSize: 12.5,
    fontWeight: "700",
  },
  btwErrorBadge: {
    backgroundColor: DANGER_BADGE_BG,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  btwErrorText: {
    color: colors.danger,
    fontSize: 11,
    fontWeight: "700",
  },
  btwBodyScroll: {
    maxHeight: 180,
  },
  btwBody: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  // Hermes lines up the columns of its commands with spaces.
  commandBody: {
    fontFamily: "monospace",
    fontSize: 12.5,
    lineHeight: 18,
  },
  btwActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 48,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.raised,
    borderColor: colors.border,
    borderWidth: 1,
  },
  btwActionText: {
    color: colors.lavender,
    fontSize: 12.5,
    fontWeight: "600",
  },
  btwCopiedText: {
    color: colors.accent,
  },
  reviewCue: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    overflow: "hidden",
  },
  reviewCueBar: {
    flexDirection: "row",
    alignItems: "center",
  },
  reviewCueToggle: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 8,
    minHeight: 48,
  },
  reviewCueText: {
    flex: 1,
    minWidth: 0,
    color: colors.muted,
    fontSize: 12.5,
    fontWeight: "500",
  },
  reviewCueChevron: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "700",
  },
  reviewCueDismiss: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  reviewDetailsList: {
    borderTopColor: colors.border,
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  reviewDetailRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  reviewDetailText: {
    flex: 1,
    minWidth: 0,
    color: colors.muted,
    fontSize: 12.5,
    lineHeight: 18,
  },
  reviewDetailDismiss: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
});
