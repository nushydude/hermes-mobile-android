import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { JsonRpcGatewayError } from "@hermes-mobile/protocol";
import { appManager } from "../state";
import { colors } from "../theme";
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
  onClose: () => void;
  onOpenAttention: () => void;
  onOpenOps: () => void;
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
  onClose,
  onOpenAttention,
  onOpenOps,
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
    return "All quiet across your fleet";
  }, [attentionCount, processCount, runningCount, subagentCount]);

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
      return "No active turns, pending approvals, or background jobs right now.";
    }
    return `${parts.join(" · ")}.`;
  }, [attentionCount, cronCount, processCount, runningCount, subagentCount]);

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

  return (
    <Sheet visible={visible} title="Catch me up" onClose={onClose}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Card style={styles.sectionCard}>
          <View style={styles.headerRow}>
            <View style={styles.flexText}>
              <Text style={ui.label}>Executive summary</Text>
              <Text
                style={[
                  styles.headline,
                  attentionCount > 0 ? { color: colors.warning } : { color: colors.accent },
                ]}
              >
                {headline}
              </Text>
            </View>
            <View
              style={[
                styles.statusIconWrap,
                attentionCount > 0 ? styles.statusIconWarning : styles.statusIconOk,
              ]}
            >
              <Ionicons
                name={attentionCount > 0 ? "alert-circle-outline" : "checkmark-circle-outline"}
                size={22}
                color={attentionCount > 0 ? colors.warning : colors.accent}
              />
            </View>
          </View>

          <Text style={ui.muted}>{summaryLine}</Text>

          <View style={styles.metricGrid}>
            <MetricTile label="Running" value={runningCount} />
            <MetricTile label="Waiting" value={attentionCount} highlight={attentionCount > 0} />
            <MetricTile label="Subagents" value={subagentCount} />
            <MetricTile label="Processes" value={processCount} />
            <MetricTile label="Cron jobs" value={cronCount} />
          </View>

          <View style={styles.recentSection}>
            <Text style={ui.label}>Recent active sessions</Text>
            {cleanTitles.length === 0 ? (
              <Text style={ui.muted}>No active sessions yet.</Text>
            ) : (
              <View style={styles.recentList}>
                {cleanTitles.map((title, idx) => (
                  <View key={`${title}-${idx}`} style={styles.recentRow}>
                    <View style={styles.recentDot} />
                    <Text style={styles.recentTitle} numberOfLines={1}>
                      {title}
                    </Text>
                  </View>
                ))}
              </View>
            )}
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
              <Text style={ui.label}>AI catch-up brief</Text>
              <Text style={ui.muted}>
                Synthesize a 3-bullet summary from your current fleet snapshot.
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
                AI briefing is not supported by this gateway version. Your local summary above is
                always up to date.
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
  recentSection: {
    gap: 6,
    marginTop: 4,
  },
  recentList: {
    gap: 6,
  },
  recentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  recentDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  recentTitle: {
    flex: 1,
    color: colors.text,
    fontSize: 13.5,
    fontWeight: "600",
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
});
