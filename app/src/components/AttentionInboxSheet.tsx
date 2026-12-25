import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import type { AgentRequest } from "./agentRequest";
import { useCommandRisk } from "./CommandRisk";
import { RequestAnswer, type LockClarifyOutcome } from "./RequestAnswer";
import { Sheet } from "./Sheet";
import { Button, Card, ui } from "./UI";
import { describeError } from "./describeError";

export interface AttentionItem extends AgentRequest {
  sessionId: string;
  sessionTitle: string;
  promptId: string;
  executionGeneration?: number;
  origin?: string;
  source?: "canonical" | "legacy";
  verified?: boolean;
  stale?: boolean;
  lastCheckedAt?: number | null;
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

const DANGER_SURFACE = "#331E21";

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
  const [checking, setChecking] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const isApproval = item.kind === "approval";
  const risk = useCommandRisk(item.command);

  const isStale = item.stale === true;
  const isAuthoritative =
    !isStale && item.verified === true && hasValidGeneration(item.executionGeneration);

  const handleRevalidate = async () => {
    if (!onRevalidateItem || checking) return;
    setChecking(true);
    setErrorText(null);
    try {
      await onRevalidateItem(item);
    } catch (err) {
      setErrorText(describeError(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <Card
      style={
        isApproval && risk.level === "high"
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
                label={checking ? "Revalidating…" : "Revalidate"}
                secondary
                disabled={checking}
                onPress={() => void handleRevalidate()}
              />
            ) : null}
            <Button
              label="Open chat"
              secondary
              disabled={checking}
              onPress={() => onJumpToSession(item.sessionId)}
            />
          </View>
        </View>
      ) : null}

      <RequestAnswer
        // A new request, or the same one in a later run, starts without the earlier answer.
        key={`${item.sessionId}:${item.promptId}:${item.executionGeneration}`}
        request={item}
        risk={risk}
        disabled={checking || !isAuthoritative}
        onApprove={(choice) => onRespondApproval(item, choice)}
        onAnswer={(answer) => onRespondClarify(item, answer)}
        onLock={onLockClarify && ((questionId, answer) => onLockClarify(item, questionId, answer))}
      />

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
    minHeight: 48,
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
  errorText: {
    color: colors.danger,
    fontSize: 12.5,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.72,
  },
});
