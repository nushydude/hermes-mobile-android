import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { JsonRpcGatewayError } from "@hermes-mobile/protocol";
import { appManager, useAppStore } from "../state";
import { colors } from "../theme";
import {
  formatContextXRay,
  type PromptCacheState,
  type RawSessionContextBreakdown,
} from "./contextXRay";
import { Sheet } from "./Sheet";
import { Button, Card, ui } from "./UI";
import { describeBranchError, describeError } from "./describeError";
import { showError } from "./showError";
import { singleTap } from "./tapGuard";

export interface ContextXRaySheetProps {
  visible: boolean;
  sessionId: string;
  endpointEpoch: number;
  onClose: () => void;
}

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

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

function cachePillColors(state: PromptCacheState): { bg: string; fg: string } {
  switch (state) {
    case "warm":
      return { bg: colors.accentSurface, fg: colors.accent };
    case "maybe":
    case "pending":
      return { bg: colors.warningSurface, fg: colors.warning };
    case "cold":
      return { bg: colors.peachSurface, fg: colors.peach };
    default:
      return { bg: colors.raised, fg: colors.muted };
  }
}

function BranchCard({
  sessionId,
  busy,
  setBusy,
  isCurrent,
  onClose,
}: {
  sessionId: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  isCurrent: () => boolean;
  onClose: () => void;
}) {
  const running = useAppStore((s) => !!s.chats[sessionId]?.running);
  const branch = async () => {
    let opening = false;
    setBusy(true);
    try {
      const { branched_session_id: copy } = await appManager.mutate(sessionId, "branch", {});
      // Without the sheet, the copy is only in the list of chats.
      if (typeof copy !== "string" || !isCurrent()) return;
      opening = true;
      onClose();
      await appManager.openSession(copy);
    } catch (error) {
      if (opening) showError("Could not open the new chat", error);
      else if (isCurrent()) showError("Could not branch this chat", describeBranchError(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card style={styles.sectionCard}>
      <Text style={ui.label}>Branch</Text>
      <Text style={ui.muted}>
        Copies this chat into a new one, so that you can try something else. This chat stays as it
        is.{running ? " What Hermes is doing now is not copied." : ""}
      </Text>
      <Button
        secondary
        label={busy ? "Branching…" : "Branch into a new chat"}
        disabled={busy}
        onPress={singleTap(() => void branch())}
      />
    </Card>
  );
}

export function ContextXRaySheet({
  visible,
  sessionId,
  endpointEpoch,
  onClose,
}: ContextXRaySheetProps) {
  const [raw, setRaw] = useState<RawSessionContextBreakdown | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [confirmCompress, setConfirmCompress] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [branching, setBranching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const visibleRef = useRef(visible);
  const sessionRef = useRef(sessionId);
  const epochRef = useRef(endpointEpoch);
  const seqRef = useRef(0);
  const compressSeqRef = useRef(0);

  visibleRef.current = visible;
  sessionRef.current = sessionId;
  epochRef.current = endpointEpoch;

  const isCurrent = useCallback(
    (expectedSession: string, expectedEpoch: number) =>
      visibleRef.current &&
      sessionRef.current === expectedSession &&
      epochRef.current === expectedEpoch &&
      appManager.getEndpointEpoch() === expectedEpoch,
    [],
  );

  const loadBreakdown = useCallback(async () => {
    const seq = ++seqRef.current;
    const targetSession = sessionId;
    const targetEpoch = endpointEpoch;

    setLoading(true);
    setErrorText(null);
    setUnavailable(false);

    try {
      const result = await appManager.request<RawSessionContextBreakdown>(
        "session.context_breakdown",
        { session_id: targetSession },
      );
      if (seqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      setRaw(result ?? null);
    } catch (error) {
      if (seqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      if (isMethodNotFound(error)) {
        setUnavailable(true);
        setRaw(null);
      } else {
        setErrorText(describeError(error, "Could not load context breakdown."));
      }
    } finally {
      if (seqRef.current === seq && isCurrent(targetSession, targetEpoch)) {
        setLoading(false);
      }
    }
  }, [endpointEpoch, isCurrent, sessionId]);

  useEffect(() => {
    if (!visible) {
      seqRef.current += 1;
      compressSeqRef.current += 1;
      setConfirmCompress(false);
      setCompressing(false);
      setNotice(null);
      return;
    }
    setRaw(null);
    setNotice(null);
    setConfirmCompress(false);
    void loadBreakdown();
  }, [visible, sessionId, endpointEpoch, loadBreakdown]);

  const formatted = useMemo(() => (raw ? formatContextXRay(raw) : null), [raw]);

  const handleCompress = async () => {
    if (compressing || !isCurrent(sessionId, endpointEpoch)) return;
    const targetSession = sessionId;
    const targetEpoch = endpointEpoch;
    const opSeq = ++compressSeqRef.current;

    setCompressing(true);
    setNotice(null);
    setErrorText(null);

    try {
      await appManager.mutate(targetSession, "compress", {});
      if (compressSeqRef.current !== opSeq || !isCurrent(targetSession, targetEpoch)) return;
      setConfirmCompress(false);
      setNotice("Context compressed. Refreshing breakdown…");
      await loadBreakdown();
      if (compressSeqRef.current === opSeq && isCurrent(targetSession, targetEpoch)) {
        setNotice("Context compressed.");
      }
    } catch (error) {
      if (compressSeqRef.current !== opSeq || !isCurrent(targetSession, targetEpoch)) return;
      if (isMethodNotFound(error)) {
        setNotice("Context compression is not supported by this gateway.");
      } else {
        setNotice(describeError(error, "Could not compress context. Try again."));
      }
    } finally {
      if (compressSeqRef.current === opSeq && isCurrent(targetSession, targetEpoch)) {
        setCompressing(false);
      }
    }
  };

  const pillTone = formatted
    ? cachePillColors(formatted.promptCache.state)
    : { bg: colors.raised, fg: colors.muted };

  const percentColor =
    formatted?.severity === "critical"
      ? colors.danger
      : formatted?.severity === "warning"
        ? colors.warning
        : colors.accent;

  return (
    <Sheet
      visible={visible}
      title="Context X-Ray"
      onClose={onClose}
      onBack={confirmCompress ? () => setConfirmCompress(false) : undefined}
      closeDisabled={compressing || branching}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {loading && !formatted ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={colors.accent} />
            <Text style={ui.muted}>Inspecting context window…</Text>
          </View>
        ) : unavailable ? (
          <Card style={styles.sectionCard}>
            <View style={styles.noticeRow}>
              <Ionicons name="information-circle-outline" size={20} color={colors.warning} />
              <Text style={[ui.text, styles.flexText]}>
                Context breakdown is not supported by this gateway version.
              </Text>
            </View>
            <Text style={ui.muted}>
              Update Hermes Gateway to inspect per-category token usage, context files, and prompt
              cache warmth.
            </Text>
          </Card>
        ) : errorText && !formatted ? (
          <Card style={styles.sectionCard}>
            <Text style={[ui.text, { color: colors.danger }]}>{errorText}</Text>
            <Button secondary label="Retry" onPress={() => void loadBreakdown()} />
          </Card>
        ) : formatted ? (
          <>
            <Card style={styles.sectionCard}>
              <View style={styles.summaryTopRow}>
                <View style={styles.flexText}>
                  <Text style={ui.label}>Context window</Text>
                  <Text style={styles.tokenHeadline}>{formatted.tokenSummary}</Text>
                  {!!formatted.model && (
                    <Text style={styles.modelSub} numberOfLines={1}>
                      {formatted.model}
                      {formatted.estimated ? " · estimated" : ""}
                    </Text>
                  )}
                </View>
                <View style={styles.percentBox}>
                  <Text style={[styles.percentText, { color: percentColor }]}>
                    {formatted.percent}%
                  </Text>
                </View>
              </View>

              <View
                accessible
                accessibilityLabel={`Context usage ${formatted.percent} percent, ${formatted.tokenSummary}`}
                style={styles.barTrack}
              >
                {formatted.categories.length > 0 ? (
                  formatted.categories.map((cat) => {
                    const widthPct =
                      formatted.maxTokens > 0
                        ? cat.percentOfMax
                        : (cat.percentOfUsed * formatted.percent) / 100;
                    if (widthPct <= 0) return null;
                    return (
                      <View
                        key={cat.id}
                        style={[
                          styles.barSegment,
                          {
                            backgroundColor: cat.color,
                            width: `${Math.min(100, Math.max(widthPct, 1.5))}%`,
                          },
                        ]}
                      />
                    );
                  })
                ) : formatted.percent > 0 ? (
                  <View
                    style={[
                      styles.barSegment,
                      {
                        backgroundColor: percentColor,
                        width: `${Math.min(100, formatted.percent)}%`,
                      },
                    ]}
                  />
                ) : null}
              </View>

              <View style={styles.metaRow}>
                <View style={[styles.cachePill, { backgroundColor: pillTone.bg }]}>
                  <View style={[styles.cacheDot, { backgroundColor: pillTone.fg }]} />
                  <Text style={[styles.cachePillText, { color: pillTone.fg }]}>
                    {formatted.promptCache.label}
                  </Text>
                  {!!formatted.promptCache.detail && (
                    <Text style={[styles.cacheDetail, { color: pillTone.fg }]}>
                      · {formatted.promptCache.detail}
                    </Text>
                  )}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Refresh context breakdown"
                  disabled={loading}
                  onPress={() => void loadBreakdown()}
                  style={({ pressed }) => [
                    styles.refreshBtn,
                    pressed && { opacity: 0.7 },
                    loading && { opacity: 0.5 },
                  ]}
                >
                  <Ionicons name="refresh" size={16} color={colors.muted} />
                </Pressable>
              </View>
            </Card>

            <Card style={styles.sectionCard}>
              <Text style={ui.label}>Categories</Text>
              {formatted.categories.length === 0 ? (
                <Text style={ui.muted}>
                  No category breakdown available yet. Send a message to populate usage.
                </Text>
              ) : (
                <View style={styles.listGap}>
                  {formatted.categories.map((cat) => (
                    <View key={cat.id} style={styles.categoryRow}>
                      <View style={[styles.swatch, { backgroundColor: cat.color }]} />
                      <Text style={[ui.text, styles.flexText]} numberOfLines={1}>
                        {cat.label}
                      </Text>
                      <Text style={styles.monoMetric}>{cat.formattedTokens}</Text>
                      <Text style={styles.pctMetric}>{Math.round(cat.percentOfUsed)}%</Text>
                    </View>
                  ))}
                </View>
              )}
            </Card>

            <Card style={styles.sectionCard}>
              <View style={styles.rowBetween}>
                <Text style={ui.label}>Largest context files</Text>
                {formatted.totalContextFiles > formatted.contextFiles.length && (
                  <Text style={ui.muted}>
                    Top {formatted.contextFiles.length} of {formatted.totalContextFiles}
                  </Text>
                )}
              </View>
              {formatted.contextFiles.length === 0 ? (
                <Text style={ui.muted}>No workspace context files loaded for this session.</Text>
              ) : (
                <View style={styles.listGap}>
                  {formatted.contextFiles.map((file, idx) => (
                    <View key={`${file.path}-${idx}`} style={styles.fileRow}>
                      <View style={styles.flexText}>
                        <Text style={styles.filePath} numberOfLines={1} ellipsizeMode="middle">
                          {file.path}
                        </Text>
                        <Text style={styles.fileMeta}>
                          {file.loaded ? "Loaded" : file.status || "Not loaded"}
                        </Text>
                      </View>
                      <Text style={styles.monoMetric}>{file.formattedTokens}</Text>
                    </View>
                  ))}
                </View>
              )}
            </Card>

            <Card style={styles.sectionCard}>
              <Text style={ui.label}>Context maintenance</Text>
              <Text style={ui.muted}>
                Summarize older turns to free context space while keeping recent work intact.
              </Text>
              {confirmCompress ? (
                <View style={styles.confirmBox}>
                  <Text style={[ui.text, { color: colors.warning }]}>
                    Compress this session's context now?
                  </Text>
                  <View style={styles.confirmActions}>
                    <View style={styles.flexText}>
                      <Button
                        secondary
                        label="Cancel"
                        disabled={compressing}
                        onPress={() => setConfirmCompress(false)}
                      />
                    </View>
                    <View style={styles.flexText}>
                      <Button
                        label={compressing ? "Compressing…" : "Confirm compress"}
                        disabled={compressing}
                        onPress={() => void handleCompress()}
                      />
                    </View>
                  </View>
                </View>
              ) : (
                <Button
                  secondary
                  label={compressing ? "Compressing…" : "Compress context"}
                  disabled={compressing}
                  onPress={() => {
                    setNotice(null);
                    setConfirmCompress(true);
                  }}
                />
              )}
              {!!notice && (
                <Text accessibilityLiveRegion="polite" style={styles.noticeText}>
                  {notice}
                </Text>
              )}
              {!!errorText && (
                <Text accessibilityLiveRegion="polite" style={[ui.muted, { color: colors.danger }]}>
                  {errorText}
                </Text>
              )}
            </Card>
          </>
        ) : (
          <Card style={styles.sectionCard}>
            <Text style={ui.muted}>No context data available for this session.</Text>
          </Card>
        )}
        <BranchCard
          sessionId={sessionId}
          busy={branching}
          setBusy={setBranching}
          isCurrent={() => isCurrent(sessionId, endpointEpoch)}
          onClose={onClose}
        />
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
  centerBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 40,
    gap: 10,
  },
  sectionCard: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  summaryTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  flexText: {
    flex: 1,
  },
  tokenHeadline: {
    color: colors.text,
    fontSize: 22,
    fontWeight: "700",
    marginTop: 2,
  },
  modelSub: {
    color: colors.muted,
    fontSize: 12.5,
    marginTop: 2,
  },
  percentBox: {
    backgroundColor: colors.raised,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minWidth: 64,
    alignItems: "center",
  },
  percentText: {
    fontSize: 18,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  barTrack: {
    height: 12,
    borderRadius: 8,
    backgroundColor: colors.raised,
    flexDirection: "row",
    overflow: "hidden",
    gap: 1.5,
  },
  barSegment: {
    height: "100%",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  cachePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexShrink: 1,
  },
  cacheDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  cachePillText: {
    fontSize: 12,
    fontWeight: "700",
  },
  cacheDetail: {
    fontSize: 12,
    opacity: 0.9,
  },
  refreshBtn: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.raised,
    alignItems: "center",
    justifyContent: "center",
  },
  listGap: {
    gap: 8,
  },
  categoryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  swatch: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  monoMetric: {
    color: colors.text,
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: "600",
  },
  pctMetric: {
    color: colors.muted,
    fontFamily: MONO_FONT,
    fontSize: 12,
    width: 38,
    textAlign: "right",
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  filePath: {
    color: colors.text,
    fontFamily: MONO_FONT,
    fontSize: 12.5,
    fontWeight: "600",
  },
  fileMeta: {
    color: colors.muted,
    fontSize: 11.5,
    marginTop: 2,
  },
  noticeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  confirmBox: {
    gap: 10,
    backgroundColor: colors.warningSurface,
    borderRadius: 14,
    padding: 12,
  },
  confirmActions: {
    flexDirection: "row",
    gap: 10,
  },
  noticeText: {
    color: colors.accent,
    fontSize: 13,
  },
});
