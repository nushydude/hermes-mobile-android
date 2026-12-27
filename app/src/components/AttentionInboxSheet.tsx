import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type Ref } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import type { AnswerOutcome } from "./agentRequest";
import { wantToAsk } from "./requestQuestion";
import { attentionItemKey, keepOrder, type AttentionItem } from "./attentionItems";
import { useCommandRisk } from "./CommandRisk";
import { RequestAnswer, type LockClarifyOutcome } from "./RequestAnswer";
import { Sheet } from "./Sheet";
import { holdTaps, singleTap } from "./tapGuard";
import { Button, Card, ui } from "./UI";
import { describeError } from "./describeError";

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
  onRespondApproval: (
    item: AttentionItem,
    choice: string,
    include?: number[],
  ) => Promise<AnswerOutcome>;
  onRespondClarify: (item: AttentionItem, answer: string) => Promise<AnswerOutcome>;
  onLockClarify?: (
    item: AttentionItem,
    questionId: string,
    answer: string,
  ) => Promise<LockClarifyOutcome | void>;
  onRevalidateItem?: (item: AttentionItem) => Promise<void>;
  onRetrySessions?: (sessionIds: string[]) => Promise<void>;
  onApprovalViewed?: (sessionId: string, promptId: string) => void;
}

type ViewRef = ComponentRef<typeof View>;

const DANGER_SURFACE = "#331E21";
/** The space above a heading that the list moved to: the edge of its card stays in view. */
const HEADING_GAP = 32;

function hasValidGeneration(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function AttentionItemCard({
  item,
  headingRef,
  onJumpToSession,
  onRespondApproval,
  onRespondClarify,
  onLockClarify,
  onRevalidateItem,
}: {
  item: AttentionItem;
  headingRef: Ref<ViewRef>;
  onJumpToSession: (sessionId: string) => void;
  onRespondApproval: (
    item: AttentionItem,
    choice: string,
    include?: number[],
  ) => Promise<AnswerOutcome>;
  onRespondClarify: (item: AttentionItem, answer: string) => Promise<AnswerOutcome>;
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
        <View
          ref={headingRef}
          accessible
          accessibilityRole="header"
          accessibilityLabel={`${isApproval ? "Approval" : "Question"}, ${item.sessionTitle || "Untitled chat"}`}
          style={styles.itemHeaderLeft}
        >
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
            {item.sessionTitle || "Untitled chat"}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open chat for ${item.sessionTitle || "Untitled chat"}`}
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
                ? "The last check failed, so this may be out of date. Check it again, or open the chat, before you answer."
                : "The app does not follow this chat now. Check the request, or open the chat, before you answer."}
            </Text>
          </View>
          <View style={styles.verificationActions}>
            {onRevalidateItem ? (
              <Button
                label={checking ? "Checking…" : "Check again"}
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
        sessionId={item.sessionId}
        request={item}
        risk={risk}
        disabled={checking || !isAuthoritative}
        onApprove={(choice, include) => onRespondApproval(item, choice, include)}
        onAnswer={(answer) => onRespondClarify(item, answer)}
        onLock={onLockClarify && ((questionId, answer) => onLockClarify(item, questionId, answer))}
      />

      {isApproval && (
        <Button
          label="Ask in the chat"
          about={item.sessionTitle}
          secondary
          onPress={singleTap(() => {
            wantToAsk(item.promptId);
            onJumpToSession(item.sessionId);
          })}
        />
      )}

      {errorText ? (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {errorText}
        </Text>
      ) : null}
    </Card>
  );
}

/**
 * Keeps the list still while it is open, and moves to the next request once an answered one goes
 * away. That one takes the place of the answered one, so without this the list can show its answers
 * and not the command that they are for.
 */
function useRequestList(visible: boolean, waiting: AttentionItem[]) {
  const [shown, setShown] = useState<string[]>([]);
  const items = keepOrder(visible ? shown : [], waiting);
  const keys = items.map(attentionItemKey);
  if (keys.join("\n") !== shown.join("\n")) setShown(keys);

  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ViewRef>(null);
  const headings = useRef(new Map<string, ViewRef>());
  const answered = useRef<string | null>(null);
  const before = useRef<string[]>([]);
  useLayoutEffect(() => {
    const previous = before.current;
    before.current = keys;
    if (!visible) {
      answered.current = null;
      return;
    }
    // Another card can now be under a finger that is on its way.
    if (previous.some((key) => !keys.includes(key))) holdTaps();
    const left = answered.current;
    if (left === null || keys.includes(left)) return;
    answered.current = null;
    // After the last one, start again with those that were passed over.
    const later = previous.slice(previous.indexOf(left) + 1).find((key) => keys.includes(key));
    const heading = headings.current.get(later ?? keys[0]);
    if (!heading || !content.current) return;
    heading.measureLayout(content.current, (_x, y) =>
      scroll.current?.scrollTo({ y: Math.max(0, y - HEADING_GAP), animated: true }),
    );
    if (Platform.OS !== "web")
      requestAnimationFrame(() => AccessibilityInfo.sendAccessibilityEvent(heading, "focus"));
  });
  return {
    items,
    scroll,
    content,
    heading: (key: string) => (view: ViewRef | null) => {
      if (view) headings.current.set(key, view);
      else headings.current.delete(key);
    },
    /** Send an answer. The function says whether it settles the whole request. */
    answer: async <T,>(item: AttentionItem, send: () => Promise<T>, settles = (_: T) => true) => {
      const key = attentionItemKey(item);
      // The request can go away before the answer is confirmed.
      answered.current = key;
      let settled = false;
      try {
        const result = await send();
        settled = settles(result);
        return result;
      } finally {
        if (!settled && answered.current === key) answered.current = null;
      }
    },
  };
}

export function AttentionInboxSheet({
  visible,
  items: waiting,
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
  const { items, scroll, content, heading, answer } = useRequestList(visible, waiting);

  useEffect(() => {
    if (!visible) {
      viewedKeysRef.current.clear();
      return;
    }
    if (!onApprovalViewed) return;
    for (const item of waiting) {
      if (item.kind !== "approval") continue;
      const key = `${item.sessionId}:${item.promptId}`;
      if (viewedKeysRef.current.has(key)) continue;
      viewedKeysRef.current.add(key);
      onApprovalViewed(item.sessionId, item.promptId);
    }
  }, [visible, waiting, onApprovalViewed]);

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
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled">
        <View ref={content} style={styles.scrollContent}>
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
            items.map((item) => {
              const key = attentionItemKey(item);
              return (
                <AttentionItemCard
                  key={key}
                  item={item}
                  headingRef={heading(key)}
                  onJumpToSession={onJumpToSession}
                  onRespondApproval={(item, choice, include) =>
                    answer(item, () => onRespondApproval(item, choice, include))
                  }
                  onRespondClarify={(item, text) =>
                    answer(item, () => onRespondClarify(item, text))
                  }
                  onLockClarify={
                    onLockClarify &&
                    ((item, questionId, text) =>
                      answer(
                        item,
                        () => onLockClarify(item, questionId, text),
                        (outcome) => !!outcome && outcome.locked && outcome.remaining === 0,
                      ))
                  }
                  onRevalidateItem={onRevalidateItem}
                />
              );
            })
          )}
        </View>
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
