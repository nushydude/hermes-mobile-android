import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { JsonRpcGatewayError } from "@hermes-mobile/protocol";
import { appManager } from "../state";
import { colors } from "../theme";
import type { SinceYouLeftItem, SinceYouLeftModel } from "./sinceYouLeft";
import { Sheet } from "./Sheet";
import { Button, Card, ui } from "./UI";

export interface BriefingSheetProps {
  visible: boolean;
  endpointEpoch: number;
  runningCount: number;
  attentionCount: number;
  subagentCount: number;
  processCount: number;
  cronCount: number;
  recentTitles: string[];
  sinceYouLeft: SinceYouLeftModel;
  lastReviewedAt: number | null;
  refreshing?: boolean;
  onClose: () => void;
  onOpenAttention: () => void;
  onOpenOps: () => void;
  onOpenSession: (sessionId: string) => void;
  onRetrySession: (sessionId: string) => void;
  onRetryAllFailed?: () => void;
  onMarkReviewed: () => void;
  onClearHistory: () => void;
}

interface LlmOneshotResponse {
  text?: string;
}

const BRIEFING_INSTRUCTIONS =
  "You are Hermes Mission Control. Write a concise 3-bullet executive catch-up briefing for a mobile operator returning to their desk. Start each line with '• '. Prioritize waiting approvals/questions first, then running sessions/background work, then suggested next action. Keep each bullet under 20 words with no preamble.";

function isMethodNotFound(error: unknown): boolean {
  if (error instanceof JsonRpcGatewayError && error.code === -32601) return true;
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: unknown }).code === -32601
  ) {
    return true;
  }
  return false;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function normalizeRecentTitles(titles: string[]): string[] {
  const result: string[] = [];
  for (const raw of titles) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (trimmed) result.push(trimmed);
    if (result.length >= 6) break;
  }
  return result;
}

function buildBriefingInput(params: {
  runningCount: number;
  attentionCount: number;
  subagentCount: number;
  processCount: number;
  cronCount: number;
  recentTitles: string[];
}): string {
  const lines = [
    `Running sessions: ${params.runningCount}`,
    `Waiting approvals/questions: ${params.attentionCount}`,
    `Active subagents: ${params.subagentCount}`,
    `Background processes: ${params.processCount}`,
    `Scheduled cron jobs: ${params.cronCount}`,
  ];
  if (params.recentTitles.length > 0) {
    lines.push(`Recent active sessions: ${params.recentTitles.join(" | ")}`);
  } else {
    lines.push("Recent active sessions: none");
  }
  return lines.join("\n");
}

function parseBullets(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function MetricTile({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: number;
  highlight?: boolean;
}) {
  return (
    <View style={[styles.metricTile, highlight && styles.metricTileHighlight]}>
      <Text style={[styles.metricValue, highlight && styles.metricValueHighlight]}>{value}</Text>
      <Text
        style={[styles.metricLabel, highlight && styles.metricLabelHighlight]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

export function BriefingSheet({
  visible,
  endpointEpoch,
  runningCount,
  attentionCount,
  subagentCount,
  processCount,
  cronCount,
  recentTitles,
  sinceYouLeft,
  lastReviewedAt,
  refreshing = false,
  onClose,
  onOpenAttention,
  onOpenOps,
  onOpenSession,
  onRetrySession,
  onRetryAllFailed,
  onMarkReviewed,
  onClearHistory,
}: BriefingSheetProps) {
  const [aiBriefing, setAiBriefing] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const visibleRef = useRef(visible);
  const epochRef = useRef(endpointEpoch);
  const seqRef = useRef(0);

  visibleRef.current = visible;
  epochRef.current = endpointEpoch;

  const isCurrent = useCallback(
    (expectedEpoch: number) =>
      visibleRef.current &&
      epochRef.current === expectedEpoch &&
      appManager.getEndpointEpoch() === expectedEpoch,
    [],
  );

  useEffect(() => {
    seqRef.current += 1;
    setLoading(false);
    setAiBriefing(null);
    setUnavailable(false);
    setErrorText(null);
  }, [visible, endpointEpoch]);

  const cleanTitles = useMemo(() => normalizeRecentTitles(recentTitles), [recentTitles]);

  const headline = useMemo(() => {
    if (attentionCount > 0) {
      return `${attentionCount} ${attentionCount === 1 ? "item needs" : "items need"} your input`;
    }
    if (runningCount > 0 || subagentCount > 0 || processCount > 0) {
      return "Hermes is actively working";
    }
    if (sinceYouLeft.hasGap) {
      return "Coverage incomplete across your fleet";
    }
    return "All quiet across your fleet";
  }, [attentionCount, processCount, runningCount, sinceYouLeft.hasGap, subagentCount]);

  const summaryLine = useMemo(() => {
    const parts: string[] = [];
    if (runningCount > 0) {
      parts.push(`${runningCount} running ${runningCount === 1 ? "session" : "sessions"}`);
    }
    if (attentionCount > 0) {
      parts.push(`${attentionCount} waiting ${attentionCount === 1 ? "approval" : "approvals"}`);
    }
    if (subagentCount > 0) {
      parts.push(`${subagentCount} ${subagentCount === 1 ? "subagent" : "subagents"}`);
    }
    if (processCount > 0) {
      parts.push(`${processCount} ${processCount === 1 ? "process" : "processes"}`);
    }
    if (cronCount > 0) {
      parts.push(`${cronCount} scheduled ${cronCount === 1 ? "job" : "jobs"}`);
    }
    if (parts.length === 0) {
      return sinceYouLeft.hasGap
        ? "No active local turns, but some sessions could not be checked."
        : "No active turns, pending approvals, or background jobs right now.";
    }
    return `${parts.join(" · ")}.`;
  }, [attentionCount, cronCount, processCount, runningCount, sinceYouLeft.hasGap, subagentCount]);

  const handleItemAction = useCallback(
    (item: SinceYouLeftItem) => {
      if (item.actionKind === "review") {
        onOpenAttention();
      } else if (item.actionKind === "retry_session") {
        onRetrySession(item.sessionId);
      } else {
        onOpenSession(item.sessionId);
      }
    },
    [onOpenAttention, onOpenSession, onRetrySession],
  );

  const handleGenerateBriefing = useCallback(async () => {
    const targetEpoch = endpointEpoch;
    if (!isCurrent(targetEpoch)) return;
    const seq = ++seqRef.current;

    setLoading(true);
    setErrorText(null);
    setUnavailable(false);

    const input = buildBriefingInput({
      runningCount,
      attentionCount,
      subagentCount,
      processCount,
      cronCount,
      recentTitles: cleanTitles,
    });

    try {
      const result = await appManager.request<LlmOneshotResponse>("llm.oneshot", {
        instructions: BRIEFING_INSTRUCTIONS,
        input,
        temperature: 0.2,
        max_tokens: 240,
      });
      if (seqRef.current !== seq || !isCurrent(targetEpoch)) return;
      const text = typeof result?.text === "string" ? result.text.trim() : "";
      if (!text) {
        setAiBriefing(null);
        setErrorText("Gateway returned an empty briefing. Try again.");
      } else {
        setAiBriefing(text);
      }
    } catch (error) {
      if (seqRef.current !== seq || !isCurrent(targetEpoch)) return;
      if (isMethodNotFound(error)) {
        setUnavailable(true);
        setAiBriefing(null);
      } else {
        setErrorText(errorMessage(error, "Could not generate AI briefing."));
      }
    } finally {
      if (seqRef.current === seq && isCurrent(targetEpoch)) {
        setLoading(false);
      }
    }
  }, [
    attentionCount,
    cleanTitles,
    cronCount,
    endpointEpoch,
    isCurrent,
    processCount,
    runningCount,
    subagentCount,
  ]);

  const briefingLines = useMemo(() => (aiBriefing ? parseBullets(aiBriefing) : []), [aiBriefing]);
  const warningTone = attentionCount > 0 || sinceYouLeft.hasGap;

  return (
    <Sheet visible={visible} title="Since you left" onClose={onClose}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Card style={styles.sectionCard}>
          <View style={styles.headerRow}>
            <View style={styles.flexText}>
              <Text style={ui.label}>{sinceYouLeft.headerText}</Text>
              <Text
                style={[
                  styles.headline,
                  warningTone ? { color: colors.warning } : { color: colors.accent },
                ]}
              >
                {headline}
              </Text>
            </View>
            <View
              style={[
                styles.statusIconWrap,
                warningTone ? styles.statusIconWarning : styles.statusIconOk,
              ]}
            >
              <Ionicons
                name={warningTone ? "alert-circle-outline" : "checkmark-circle-outline"}
                size={22}
                color={warningTone ? colors.warning : colors.accent}
              />
            </View>
          </View>

          <Text style={ui.muted}>{summaryLine}</Text>

          {sinceYouLeft.hasGap ? (
            <View style={styles.gapBox}>
              <View style={styles.gapHeaderRow}>
                <Ionicons name="warning-outline" size={16} color={colors.warning} />
                <Text style={styles.gapTitle}>Partial coverage or replay gap</Text>
              </View>
              {sinceYouLeft.coverageGaps.map((gap, idx) => (
                <Text key={idx} style={styles.gapLine}>
                  • {gap}
                </Text>
              ))}
              {onRetryAllFailed ? (
                <Button
                  label={refreshing ? "Retrying…" : "Retry unchecked sessions"}
                  secondary
                  disabled={refreshing}
                  onPress={onRetryAllFailed}
                />
              ) : null}
            </View>
          ) : null}

          <View style={styles.metricGrid}>
            <MetricTile label="Running" value={runningCount} />
            <MetricTile label="Waiting" value={attentionCount} highlight={attentionCount > 0} />
            <MetricTile label="Subagents" value={subagentCount} />
            <MetricTile label="Processes" value={processCount} />
            <MetricTile label="Cron jobs" value={cronCount} />
          </View>

          {sinceYouLeft.sections.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={ui.muted}>
                {sinceYouLeft.canShowAllClear
                  ? "Nothing new since your last review."
                  : "No local changes recorded, and fleet coverage is incomplete."}
              </Text>
            </View>
          ) : (
            <View style={styles.timelineWrap}>
              {sinceYouLeft.sections.map((section) => (
                <View key={section.id} style={styles.timelineSection}>
                  <Text style={ui.label}>{section.title}</Text>
                  <View style={styles.timelineList}>
                    {section.items.map((item) => (
                      <View key={item.key} style={styles.timelineRow}>
                        <View style={styles.timelineBody}>
                          <View style={styles.timelineTitleRow}>
                            <Text style={styles.timelineSessionTitle} numberOfLines={1}>
                              {item.sessionTitle}
                            </Text>
                            {item.timeLabel ? (
                              <Text style={styles.timelineTime}>{item.timeLabel}</Text>
                            ) : null}
                          </View>
                          <Text style={styles.timelineSummary} numberOfLines={2}>
                            {item.summary}
                          </Text>
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${item.actionLabel} for ${item.sessionTitle}`}
                          onPress={() => handleItemAction(item)}
                          style={({ pressed }) => [
                            styles.timelineActionBtn,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.timelineActionText}>{item.actionLabel}</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          )}

          <View style={styles.actionsRow}>
            <View style={styles.flexText}>
              <Button label="Mark reviewed" onPress={onMarkReviewed} />
            </View>
            <View style={styles.flexText}>
              <Button
                label="Clear history"
                secondary
                disabled={lastReviewedAt === null}
                onPress={onClearHistory}
              />
            </View>
          </View>

          <View style={styles.actionsRow}>
            <View style={styles.flexText}>
              <Button
                label={attentionCount > 0 ? `Review Inbox (${attentionCount})` : "Review Inbox"}
                secondary={attentionCount === 0}
                onPress={onOpenAttention}
              />
            </View>
            <View style={styles.flexText}>
              <Button label="Open Ops" secondary onPress={onOpenOps} />
            </View>
          </View>
        </Card>

        <Card style={styles.sectionCard}>
          <View style={styles.headerRow}>
            <View style={styles.flexText}>
              <Text style={ui.label}>AI catch-up brief (optional)</Text>
              <Text style={ui.muted}>
                Synthesize a 3-bullet summary from your current fleet snapshot on request.
              </Text>
            </View>
            <Ionicons name="sparkles-outline" size={20} color={colors.lavender} />
          </View>

          {loading ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={colors.accent} />
              <Text style={ui.muted}>Synthesizing briefing…</Text>
            </View>
          ) : null}

          {unavailable ? (
            <View style={styles.infoBox}>
              <Ionicons name="information-circle-outline" size={18} color={colors.warning} />
              <Text style={[ui.muted, styles.flexText]}>
                AI briefing is not supported by this gateway version. Your deterministic timeline
                above is always up to date.
              </Text>
            </View>
          ) : null}

          {errorText ? (
            <Text accessibilityRole="alert" style={styles.errorText}>
              {errorText}
            </Text>
          ) : null}

          {briefingLines.length > 0 ? (
            <View style={styles.briefingBox}>
              {briefingLines.map((line, idx) => (
                <Text key={idx} selectable style={styles.briefingLine}>
                  {line}
                </Text>
              ))}
            </View>
          ) : null}

          <Button
            label={
              loading
                ? "Generating briefing…"
                : aiBriefing
                  ? "Regenerate AI briefing"
                  : "Generate AI briefing"
            }
            secondary={!!aiBriefing}
            disabled={loading || unavailable}
            onPress={() => void handleGenerateBriefing()}
          />
        </Card>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexShrink: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 24,
    gap: 12,
  },
  sectionCard: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  flexText: {
    flex: 1,
  },
  headline: {
    fontSize: 19,
    fontWeight: "700",
    marginTop: 2,
  },
  statusIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  statusIconOk: {
    backgroundColor: colors.accentSurface,
  },
  statusIconWarning: {
    backgroundColor: colors.warningSurface,
  },
  gapBox: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 6,
  },
  gapHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  gapTitle: {
    color: colors.warning,
    fontSize: 13,
    fontWeight: "700",
  },
  gapLine: {
    color: colors.text,
    fontSize: 12.5,
    lineHeight: 18,
  },
  metricGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 2,
  },
  metricTile: {
    flexGrow: 1,
    minWidth: 88,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 2,
  },
  metricTileHighlight: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
  },
  metricValue: {
    color: colors.text,
    fontSize: 18,
    fontWeight: "700",
  },
  metricValueHighlight: {
    color: colors.warning,
  },
  metricLabel: {
    color: colors.muted,
    fontSize: 11.5,
    fontWeight: "600",
  },
  metricLabelHighlight: {
    color: colors.warning,
  },
  emptyBox: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 12,
  },
  timelineWrap: {
    gap: 12,
    marginTop: 4,
  },
  timelineSection: {
    gap: 6,
  },
  timelineList: {
    gap: 6,
  },
  timelineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  timelineBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  timelineTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  timelineSessionTitle: {
    flex: 1,
    color: colors.text,
    fontSize: 13.5,
    fontWeight: "700",
  },
  timelineTime: {
    color: colors.muted,
    fontSize: 11.5,
  },
  timelineSummary: {
    color: colors.muted,
    fontSize: 12.5,
    lineHeight: 17,
  },
  timelineActionBtn: {
    backgroundColor: colors.raised,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: "center",
  },
  timelineActionText: {
    color: colors.accent,
    fontSize: 12.5,
    fontWeight: "700",
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
  },
  infoBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: colors.warningSurface,
    borderRadius: 12,
    padding: 10,
  },
  briefingBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.lavender,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  briefingLine: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  errorText: {
    color: colors.danger,
    fontSize: 12.5,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.72,
  },
});
