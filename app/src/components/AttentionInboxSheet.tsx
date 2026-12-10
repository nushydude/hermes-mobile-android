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
}

export interface AttentionInboxSheetProps {
  visible: boolean;
  items: AttentionItem[];
  onClose: () => void;
  onJumpToSession: (sessionId: string) => void;
  onRespondApproval: (sessionId: string, promptId: string, choice: string) => Promise<void>;
  onRespondClarify: (sessionId: string, promptId: string, answer: string) => Promise<void>;
  onLockClarify?: (
    sessionId: string,
    promptId: string,
    questionId: string,
    answer: string,
  ) => Promise<void>;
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

function AttentionItemCard({
  item,
  onJumpToSession,
  onRespondApproval,
  onRespondClarify,
  onLockClarify,
}: {
  item: AttentionItem;
  onJumpToSession: (sessionId: string) => void;
  onRespondApproval: (sessionId: string, promptId: string, choice: string) => Promise<void>;
  onRespondClarify: (sessionId: string, promptId: string, answer: string) => Promise<void>;
  onLockClarify?: (
    sessionId: string,
    promptId: string,
    questionId: string,
    answer: string,
  ) => Promise<void>;
}) {
  const [answer, setAnswer] = useState("");
  const [selectedChoices, setSelectedChoices] = useState<string[]>([]);
  const [batchAnswers, setBatchAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [errorText, setErrorText] = useState<string | null>(null);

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

  const runAction = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErrorText(null);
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
    void runAction(() => onRespondApproval(item.sessionId, item.promptId, value));
  };

  const handleClarifyChoice = (value: string) => {
    if (item.multiSelect) {
      setSelectedChoices((prev) =>
        prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value],
      );
      return;
    }
    void runAction(() => onRespondClarify(item.sessionId, item.promptId, value));
  };

  const handleClarifySubmit = () => {
    const payload = item.multiSelect
      ? [...selectedChoices, answer.trim()].filter(Boolean).join(", ")
      : answer.trim();
    if (!payload) return;
    void runAction(() => onRespondClarify(item.sessionId, item.promptId, payload));
  };

  const handleLockQuestion = (questionId: string, questionAnswer: string) => {
    if (!onLockClarify) return;
    const trimmed = questionAnswer.trim();
    if (!trimmed) return;
    void runAction(() => onLockClarify(item.sessionId, item.promptId, questionId, trimmed));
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
                disabled={busy}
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
            const isLocked = !!sub.locked;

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
                        disabled={busy}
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
                      editable={!busy}
                      style={[ui.input, styles.batchInput]}
                    />
                    {onLockClarify ? (
                      <Button
                        label="Lock"
                        secondary
                        disabled={busy || !value.trim()}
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
            disabled={busy || Object.values(batchAnswers).every((entry) => !entry.trim())}
            onPress={() => {
              const combined = item
                .questions!.map((sub, idx) => {
                  const qId = sub.id ?? String(idx);
                  const val = (batchAnswers[qId] ?? "").trim();
                  return val ? `${sub.question}: ${val}` : "";
                })
                .filter(Boolean)
                .join("\n");
              if (!combined) return;
              void runAction(() => onRespondClarify(item.sessionId, item.promptId, combined));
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
                    disabled={busy}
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
            editable={!busy}
            style={ui.input}
          />
          <Button
            label="Answer"
            disabled={
              busy ||
              (item.multiSelect ? selectedChoices.length === 0 && !answer.trim() : !answer.trim())
            }
            onPress={handleClarifySubmit}
          />
        </>
      )}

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
  onClose,
  onJumpToSession,
  onRespondApproval,
  onRespondClarify,
  onLockClarify,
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

  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContent}>
        {items.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="checkmark-circle-outline" size={30} color={colors.accent} />
            <Text style={styles.emptyTitle}>All caught up</Text>
            <Text style={ui.muted}>No pending approvals or questions right now.</Text>
          </View>
        ) : (
          items.map((item) => (
            <AttentionItemCard
              key={`${item.sessionId}:${item.promptId}`}
              item={item}
              onJumpToSession={onJumpToSession}
              onRespondApproval={onRespondApproval}
              onRespondClarify={onRespondClarify}
              onLockClarify={onLockClarify}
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
  emptyState: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 32,
    gap: 6,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: "700",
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
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    gap: 8,
  },
  batchQuestionHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  batchQuestionIndex: {
    color: colors.lavender,
    fontSize: 12,
    fontWeight: "700",
    marginTop: 2,
  },
  batchQuestionText: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  lockedBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.accentSurface,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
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
  errorText: {
    color: colors.danger,
    fontSize: 12.5,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.72,
  },
});
