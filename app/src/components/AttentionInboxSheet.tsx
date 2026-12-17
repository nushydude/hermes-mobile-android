import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import { classifyCommandRisk } from "./approvalRisk";
import { Sheet } from "./Sheet";
import { Button, Card, ui } from "./UI";

export interface AttentionItem {
  sessionId: string;
  sessionTitle: string;
  promptId: string;
  kind: "approval" | "clarify";
  command?: string;
  description?: string;
  question?: string;
  choices?: unknown[];
  multiSelect?: boolean;
  questions?: Array<{ id?: string; question: string; choices?: unknown[]; locked?: boolean }>;
  executionGeneration?: number;
  origin?: string;
  source?: "canonical" | "legacy";
  verified?: boolean;
  stale?: boolean;
  lastCheckedAt?: number | null;
}

export interface LockClarifyOutcome {
  locked: boolean;
  expired: boolean;
  remaining?: number;
}

export interface AttentionInboxSheetProps {
  visible: boolean;
  items: AttentionItem[];
  checkedCount?: number;
  totalEligibleCount?: number;
  failedSessionIds?: string[];
  partialCoverage?: boolean;
  approvalDiscoverySupported?: boolean | null;
  fleetError?: string | null;
  refreshing?: boolean;
  connected?: boolean;
  onClose: () => void;
  onJumpToSession: (sessionId: string) => void;
  onRespondApproval: (item: AttentionItem, choice: string) => Promise<void>;
  onRespondClarify: (item: AttentionItem, answer: string) => Promise<void>;
  onLockClarify?: (
    item: AttentionItem,
    questionId: string,
    answer: string,
  ) => Promise<LockClarifyOutcome | void>;
  onRevalidateItem?: (item: AttentionItem) => Promise<void>;
  onRetrySessions?: (sessionIds: string[]) => Promise<void>;
  onApprovalViewed?: (sessionId: string, promptId: string) => void;
}

interface NormalizedChoice {
  value: string;
  label: string;
}

const DANGER_SURFACE = "#331E21";
const DANGER_BADGE_BG = "#4D262B";
const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

const DEFAULT_APPROVAL_CHOICES: readonly NormalizedChoice[] = [
  { value: "once", label: "Allow once" },
  { value: "deny", label: "Deny" },
];

function normalizeChoices(raw?: unknown[]): NormalizedChoice[] {
  if (!Array.isArray(raw)) return [];
  const result: NormalizedChoice[] = [];
  for (const choice of raw) {
    if (typeof choice === "string") {
      const trimmed = choice.trim();
      if (trimmed) result.push({ value: trimmed, label: trimmed });
      continue;
    }
    if (choice && typeof choice === "object") {
      const record = choice as Record<string, unknown>;
      const value = String(record.value ?? record.id ?? record.label ?? "").trim();
      const label = String(record.label ?? value).trim();
      if (value) result.push({ value, label: label || value });
    }
  }
  return result;
}

function isDenyChoice(choice: NormalizedChoice): boolean {
  const token = `${choice.value} ${choice.label}`.toLowerCase();
  return token.includes("deny") || token.includes("reject") || token.includes("cancel");
}

function hasValidGeneration(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function AttentionItemCard({
  item,
  onJumpToSession,
  onRespondApproval,
  onRespondClarify,
  onLockClarify,
  onRevalidateItem,
}: {
  item: AttentionItem;
  onJumpToSession: (sessionId: string) => void;
  onRespondApproval: (item: AttentionItem, choice: string) => Promise<void>;
  onRespondClarify: (item: AttentionItem, answer: string) => Promise<void>;
  onLockClarify?: (
    item: AttentionItem,
    questionId: string,
    answer: string,
  ) => Promise<LockClarifyOutcome | void>;
  onRevalidateItem?: (item: AttentionItem) => Promise<void>;
}) {
  const [answer, setAnswer] = useState("");
  const [selectedChoices, setSelectedChoices] = useState<string[]>([]);
  const [batchAnswers, setBatchAnswers] = useState<Record<string, string>>({});
  const [locallyLockedIds, setLocallyLockedIds] = useState<string[]>([]);
  const [lockFeedback, setLockFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    setAnswer("");
    setSelectedChoices([]);
    setBatchAnswers({});
    setLocallyLockedIds([]);
    setLockFeedback(null);
    setErrorText(null);
  }, [item.sessionId, item.promptId, item.executionGeneration]);

  const isApproval = item.kind === "approval";
  const isBatchClarify = !isApproval && Array.isArray(item.questions) && item.questions.length > 1;
  const singleQuestion = !isApproval && !isBatchClarify ? item.questions?.[0] : undefined;
  const singleQuestionText =
    item.question || singleQuestion?.question || item.description || "Hermes needs your input.";
  const parsedChoices = normalizeChoices(
    item.choices && item.choices.length > 0 ? item.choices : singleQuestion?.choices,
  );
  const effectiveApprovalChoices =
    parsedChoices.length > 0 ? parsedChoices : [...DEFAULT_APPROVAL_CHOICES];
  const risk = item.command ? classifyCommandRisk(item.command) : null;

  const isStale = item.stale === true;
  const isAuthoritative =
    !isStale && item.verified === true && hasValidGeneration(item.executionGeneration);
  const actionsDisabled = busy || !isAuthoritative;

  const runAction = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErrorText(null);
    setLockFeedback(null);
    try {
      await fn();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleApprovalChoice = (value: string) => {
    if (!isAuthoritative) return;
    void runAction(() => onRespondApproval(item, value));
  };

  const handleClarifyChoice = (value: string) => {
    if (!isAuthoritative) return;
    if (item.multiSelect) {
      setSelectedChoices((prev) =>
        prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value],
      );
      return;
    }
    void runAction(() => onRespondClarify(item, value));
  };

  const handleClarifySubmit = () => {
    if (!isAuthoritative) return;
    const payload = item.multiSelect
      ? [...selectedChoices, answer.trim()].filter(Boolean).join(", ")
      : answer.trim();
    if (!payload) return;
    void runAction(() => onRespondClarify(item, payload));
  };

  const handleLockQuestion = (questionId: string, questionAnswer: string) => {
    if (!onLockClarify || !isAuthoritative) return;
    const trimmed = questionAnswer.trim();
    if (!trimmed) return;
    void runAction(async () => {
      const outcome = await onLockClarify(item, questionId, trimmed);
      if (!outcome) return;
      if (outcome.expired) {
        setErrorText("This question prompt has expired and could not be locked.");
        return;
      }
      if (outcome.locked) {
        setLocallyLockedIds((prev) => (prev.includes(questionId) ? prev : [...prev, questionId]));
        if (typeof outcome.remaining === "number") {
          setLockFeedback(
            outcome.remaining > 0
              ? `Answer locked · ${outcome.remaining} ${outcome.remaining === 1 ? "question" : "questions"} remaining`
              : "All questions locked.",
          );
        } else {
          setLockFeedback("Answer locked.");
        }
        return;
      }
      setErrorText("Could not lock answer. Revalidate or open chat.");
    });
  };

  const handleRevalidate = () => {
    if (!onRevalidateItem) return;
    void runAction(() => onRevalidateItem(item));
  };

  return (
    <Card
      style={
        risk?.level === "high"
          ? styles.itemCardHighRisk
          : isApproval
            ? styles.itemCardApproval
            : styles.itemCardClarify
      }
    >
      <View style={styles.itemHeader}>
        <View style={styles.itemHeaderLeft}>
          <View
            style={[
              styles.kindBadge,
              isApproval ? styles.kindBadgeApproval : styles.kindBadgeClarify,
            ]}
          >
            <Text
              style={[
                styles.kindBadgeText,
                isApproval ? styles.kindBadgeTextApproval : styles.kindBadgeTextClarify,
              ]}
            >
              {isApproval ? "Approval" : "Question"}
            </Text>
          </View>
          <Text numberOfLines={1} style={styles.sessionTitle}>
            {item.sessionTitle || "Session"}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open chat for ${item.sessionTitle || "session"}`}
          onPress={() => onJumpToSession(item.sessionId)}
          style={({ pressed }) => [styles.openChatLink, pressed && styles.pressed]}
        >
          <Text style={styles.openChatText}>Open chat</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.accent} />
        </Pressable>
      </View>

      {!isAuthoritative ? (
        <View style={styles.verificationBanner}>
          <View style={styles.verificationTextWrap}>
            <Ionicons name="warning-outline" size={15} color={colors.warning} />
            <Text style={styles.verificationText}>
              {isStale
                ? "Stale — last refresh failed. Revalidate or open chat before responding."
                : "Unverified fleet item — open chat or revalidate against the active session before responding."}
            </Text>
          </View>
          <View style={styles.verificationActions}>
            {onRevalidateItem ? (
              <Button
                label={busy ? "Revalidating…" : "Revalidate"}
                secondary
                disabled={busy}
                onPress={handleRevalidate}
              />
            ) : null}
            <Button
              label="Open chat"
              secondary
              disabled={busy}
              onPress={() => onJumpToSession(item.sessionId)}
            />
          </View>
        </View>
      ) : null}

      {isApproval ? (
        <>
          {item.description ? (
            <Text selectable style={ui.text}>
              {item.description}
            </Text>
          ) : null}

          {item.command ? (
            <View style={styles.commandBox}>
              {risk && risk.level !== "low" ? (
                <View style={styles.riskRow}>
                  <View
                    style={[
                      styles.riskBadge,
                      risk.level === "high" ? styles.riskBadgeHigh : styles.riskBadgeMedium,
                    ]}
                  >
                    <Ionicons
                      name="warning-outline"
                      size={12}
                      color={risk.level === "high" ? colors.danger : colors.warning}
                    />
                    <Text
                      style={[
                        styles.riskBadgeText,
                        risk.level === "high"
                          ? styles.riskBadgeTextHigh
                          : styles.riskBadgeTextMedium,
                      ]}
                    >
                      {risk.level === "high" ? "HIGH RISK" : "MEDIUM RISK"}
                    </Text>
                  </View>
                  {risk.reasons.length > 0 ? (
                    <Text style={styles.riskReasons}>{risk.reasons.join(" · ")}</Text>
                  ) : null}
                </View>
              ) : null}
              <Text selectable style={styles.commandText}>
                {item.command}
              </Text>
            </View>
          ) : !item.description ? (
            <Text style={ui.text}>Command approval requested.</Text>
          ) : null}

          <View style={styles.choicesWrap}>
            {effectiveApprovalChoices.map((choice) => (
              <Button
                key={choice.value}
                label={choice.label}
                secondary={isDenyChoice(choice)}
                disabled={actionsDisabled}
                onPress={() => handleApprovalChoice(choice.value)}
              />
            ))}
          </View>
        </>
      ) : isBatchClarify && item.questions ? (
        <View style={styles.batchList}>
          {item.questions.map((sub, idx) => {
            const qId = sub.id ?? String(idx);
            const subChoices = normalizeChoices(sub.choices);
            const value = batchAnswers[qId] ?? "";
            const isLocked = !!sub.locked || locallyLockedIds.includes(qId);

            return (
              <View key={qId} style={styles.batchQuestionBox}>
                <View style={styles.batchQuestionHeader}>
                  <Text style={styles.batchQuestionIndex}>Q{idx + 1}</Text>
                  <Text selectable style={styles.batchQuestionText}>
                    {sub.question}
                  </Text>
                  {isLocked ? (
                    <View style={styles.lockedBadge}>
                      <Ionicons name="lock-closed" size={11} color={colors.accent} />
                      <Text style={styles.lockedBadgeText}>Locked</Text>
                    </View>
                  ) : null}
                </View>

                {subChoices.length > 0 && !isLocked ? (
                  <View style={styles.choicesWrap}>
                    {subChoices.map((choice) => (
                      <Button
                        key={choice.value}
                        label={choice.label}
                        secondary={value !== choice.value}
                        disabled={actionsDisabled}
                        onPress={() =>
                          setBatchAnswers((prev) => ({ ...prev, [qId]: choice.value }))
                        }
                      />
                    ))}
                  </View>
                ) : null}

                {!isLocked ? (
                  <View style={styles.batchInputRow}>
                    <TextInput
                      accessibilityLabel={`Answer for question ${idx + 1}`}
                      value={value}
                      onChangeText={(text) => setBatchAnswers((prev) => ({ ...prev, [qId]: text }))}
                      placeholder="Your answer"
                      placeholderTextColor={colors.muted}
                      editable={!actionsDisabled}
                      style={[ui.input, styles.batchInput]}
                    />
                    {onLockClarify ? (
                      <Button
                        label="Lock"
                        secondary
                        disabled={actionsDisabled || !value.trim()}
                        onPress={() => handleLockQuestion(qId, value)}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}

          <Button
            label="Submit answers"
            disabled={
              actionsDisabled || Object.values(batchAnswers).every((entry) => !entry.trim())
            }
            onPress={() => {
              if (!isAuthoritative) return;
              const combined = item
                .questions!.map((sub, idx) => {
                  const qId = sub.id ?? String(idx);
                  const val = (batchAnswers[qId] ?? "").trim();
                  return val ? `${sub.question}: ${val}` : "";
                })
                .filter(Boolean)
                .join("\n");
              if (!combined) return;
              void runAction(() => onRespondClarify(item, combined));
            }}
          />
        </View>
      ) : (
        <>
          <Text selectable style={ui.text}>
            {singleQuestionText}
          </Text>

          {parsedChoices.length > 0 ? (
            <View style={styles.choicesWrap}>
              {parsedChoices.map((choice) => {
                const isSelected = selectedChoices.includes(choice.value);
                return (
                  <Button
                    key={choice.value}
                    label={`${isSelected ? "✓ " : ""}${choice.label}`}
                    secondary={!isSelected}
                    disabled={actionsDisabled}
                    onPress={() => handleClarifyChoice(choice.value)}
                  />
                );
              })}
            </View>
          ) : null}

          <TextInput
            accessibilityLabel="Your answer"
            value={answer}
            onChangeText={setAnswer}
            placeholder="Type your answer"
            placeholderTextColor={colors.muted}
            editable={!actionsDisabled}
            style={ui.input}
          />
          <Button
            label="Answer"
            disabled={
              actionsDisabled ||
              (item.multiSelect ? selectedChoices.length === 0 && !answer.trim() : !answer.trim())
            }
            onPress={handleClarifySubmit}
          />
        </>
      )}

      {lockFeedback ? <Text style={styles.lockFeedbackText}>{lockFeedback}</Text> : null}

      {errorText ? (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {errorText}
        </Text>
      ) : null}
    </Card>
  );
}

export function AttentionInboxSheet({
  visible,
  items,
  checkedCount = 0,
  totalEligibleCount = 0,
  failedSessionIds = [],
  partialCoverage = false,
  approvalDiscoverySupported = null,
  fleetError = null,
  refreshing = false,
  connected = true,
  onClose,
  onJumpToSession,
  onRespondApproval,
  onRespondClarify,
  onLockClarify,
  onRevalidateItem,
  onRetrySessions,
  onApprovalViewed,
}: AttentionInboxSheetProps) {
  const viewedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!visible) {
      viewedKeysRef.current.clear();
      return;
    }
    if (!onApprovalViewed) return;
    for (const item of items) {
      if (item.kind !== "approval") continue;
      const key = `${item.sessionId}:${item.promptId}`;
      if (viewedKeysRef.current.has(key)) continue;
      viewedKeysRef.current.add(key);
      onApprovalViewed(item.sessionId, item.promptId);
    }
  }, [visible, items, onApprovalViewed]);

  const title =
    items.length > 0 ? `Needs your attention (${items.length})` : "Needs your attention";

  const missingCount = Math.max(
    failedSessionIds.length,
    Math.max(0, totalEligibleCount - checkedCount),
  );
  const hasCoverageIssue =
    partialCoverage ||
    failedSessionIds.length > 0 ||
    !!fleetError ||
    approvalDiscoverySupported === false ||
    !connected;

  const coverageSummary =
    approvalDiscoverySupported === false
      ? "Cross-session prompt discovery is not supported by this gateway."
      : !connected
        ? "Offline — showing locally observed prompts only."
        : hasCoverageIssue
          ? `${checkedCount} of ${totalEligibleCount} sessions checked · ${missingCount} could not be checked`
          : `${checkedCount} of ${totalEligibleCount} sessions checked`;

  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContent}>
        {(totalEligibleCount > 0 || hasCoverageIssue) && (
          <View style={[styles.coverageBar, hasCoverageIssue && styles.coverageBarWarning]}>
            <View style={styles.coverageTextCol}>
              <Text style={hasCoverageIssue ? styles.coverageWarningText : ui.muted}>
                {coverageSummary}
              </Text>
              {fleetError && approvalDiscoverySupported !== false ? (
                <Text style={styles.coverageErrorDetail}>{fleetError}</Text>
              ) : null}
            </View>
            {onRetrySessions &&
            failedSessionIds.length > 0 &&
            approvalDiscoverySupported !== false ? (
              <Button
                label={refreshing ? "Retrying…" : "Retry"}
                secondary
                disabled={refreshing}
                onPress={() => void onRetrySessions(failedSessionIds)}
              />
            ) : null}
          </View>
        )}

        {items.length === 0 ? (
          hasCoverageIssue ? (
            <View style={styles.emptyState}>
              <Ionicons name="alert-circle-outline" size={30} color={colors.warning} />
              <Text style={styles.emptyTitle}>Inbox coverage incomplete</Text>
              <Text style={[ui.muted, styles.centeredMuted]}>
                {approvalDiscoverySupported === false
                  ? "This gateway does not support cross-session prompt discovery. Open a chat to inspect active prompts."
                  : `${checkedCount} of ${totalEligibleCount} sessions checked · ${missingCount} could not be checked. Some sessions may still need your attention.`}
              </Text>
              {onRetrySessions &&
              failedSessionIds.length > 0 &&
              approvalDiscoverySupported !== false ? (
                <Button
                  label={refreshing ? "Retrying…" : "Retry failed sessions"}
                  secondary
                  disabled={refreshing}
                  onPress={() => void onRetrySessions(failedSessionIds)}
                />
              ) : null}
            </View>
          ) : (
            <View style={styles.emptyState}>
              <Ionicons name="checkmark-circle-outline" size={30} color={colors.accent} />
              <Text style={styles.emptyTitle}>All caught up</Text>
              <Text style={ui.muted}>No pending approvals or questions right now.</Text>
            </View>
          )
        ) : (
          items.map((item) => (
            <AttentionItemCard
              key={`${item.sessionId}:${item.promptId}`}
              item={item}
              onJumpToSession={onJumpToSession}
              onRespondApproval={onRespondApproval}
              onRespondClarify={onRespondClarify}
              onLockClarify={onLockClarify}
              onRevalidateItem={onRevalidateItem}
            />
          ))
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 24,
    gap: 12,
  },
  coverageBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  coverageBarWarning: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
  },
  coverageTextCol: {
    flex: 1,
    gap: 2,
  },
  coverageWarningText: {
    color: colors.warning,
    fontSize: 12.5,
    fontWeight: "700",
  },
  coverageErrorDetail: {
    color: colors.muted,
    fontSize: 12,
  },
  emptyState: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 32,
    gap: 8,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: "700",
  },
  centeredMuted: {
    textAlign: "center",
    paddingHorizontal: 12,
  },
  itemCardApproval: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
    borderWidth: 1,
  },
  itemCardHighRisk: {
    backgroundColor: DANGER_SURFACE,
    borderColor: colors.danger,
    borderWidth: 1.5,
  },
  itemCardClarify: {
    backgroundColor: colors.raised,
    borderColor: colors.lavender,
    borderWidth: 1,
  },
  itemHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  itemHeaderLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  kindBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  kindBadgeApproval: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
  },
  kindBadgeClarify: {
    backgroundColor: colors.lavenderSurface,
    borderColor: colors.lavender,
  },
  kindBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  kindBadgeTextApproval: {
    color: colors.warning,
  },
  kindBadgeTextClarify: {
    color: colors.lavender,
  },
  sessionTitle: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    fontWeight: "700",
  },
  openChatLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  openChatText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: "700",
  },
  verificationBanner: {
    backgroundColor: colors.bg,
    borderColor: colors.warning,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  verificationTextWrap: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
  },
  verificationText: {
    flex: 1,
    color: colors.warning,
    fontSize: 12.5,
    fontWeight: "600",
  },
  verificationActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  commandBox: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
    gap: 8,
  },
  riskRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  riskBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  riskBadgeHigh: {
    backgroundColor: DANGER_BADGE_BG,
    borderColor: colors.danger,
  },
  riskBadgeMedium: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
  },
  riskBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  riskBadgeTextHigh: {
    color: colors.danger,
  },
  riskBadgeTextMedium: {
    color: colors.warning,
  },
  riskReasons: {
    flex: 1,
    minWidth: 120,
    color: colors.muted,
    fontSize: 12,
  },
  commandText: {
    color: colors.text,
    fontFamily: MONO_FONT,
    fontSize: 13,
    lineHeight: 19,
  },
  choicesWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  batchList: {
    gap: 10,
  },
  batchQuestionBox: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  batchQuestionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  batchQuestionIndex: {
    color: colors.lavender,
    fontSize: 12,
    fontWeight: "700",
  },
  batchQuestionText: {
    flex: 1,
    color: colors.text,
    fontSize: 13.5,
    fontWeight: "600",
  },
  lockedBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.accentSurface,
  },
  lockedBadgeText: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: "700",
  },
  batchInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  batchInput: {
    flex: 1,
  },
  lockFeedbackText: {
    color: colors.accent,
    fontSize: 12.5,
    fontWeight: "600",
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
