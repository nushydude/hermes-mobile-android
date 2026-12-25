import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { JsonRpcGatewayError } from "@hermes-mobile/protocol";
import { appManager } from "../state";
import { colors } from "../theme";
import { countLines } from "./diffParser";
import { DiffView } from "./DiffView";
import { Sheet } from "./Sheet";
import { Button, Card, ui } from "./UI";

export interface ChangesSheetProps {
  visible: boolean;
  sessionId: string;
  endpointEpoch: number;
  onClose: () => void;
}

type ChangesTab = "diff" | "checkpoints";
type EditApprovalPolicy = "ask" | "workspace_session" | "session";

interface RollbackSessionDiffResult {
  enabled: boolean;
  success?: boolean;
  stat?: string;
  diff?: string;
  diff_lines?: number;
  empty?: boolean;
  error?: string | null;
}

interface VerificationEvidenceRow {
  command?: string | null;
  canonical_command?: string | null;
  status?: string | null;
  exit_code?: number | null;
  output_summary?: string | null;
}

interface VerificationStatusResult {
  verification?: {
    status: string;
    evidence?: VerificationEvidenceRow | null;
    root?: string | null;
    changed_paths?: string[] | null;
  } | null;
}

interface ShellExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

interface RollbackCheckpoint {
  hash?: string;
  timestamp?: string;
  message?: string;
}

interface RollbackListResult {
  enabled: boolean;
  checkpoints?: RollbackCheckpoint[];
}

interface RollbackDiffResult {
  stat?: string;
  diff?: string;
  rendered?: string | null;
}

interface RollbackRestoreResult {
  success: boolean;
  restored_to?: string | null;
  reason?: string | null;
  restored_files?: string[] | null;
  history_removed?: number | null;
  error?: string | null;
}

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

/** The gateway cuts a checkpoint's diff to this many characters, and does not say so. */
const CHECKPOINT_DIFF_LENGTH = 4000;

/** The gateway cuts a session's diff to what fits in one message, and reports how long it was. */
function sessionDiffNotice({ diff = "", diff_lines: total = 0 }: RollbackSessionDiffResult) {
  const sent = countLines(diff);
  if (sent >= total) return undefined;
  const [part, whole] = [sent, total].map((value) => value.toLocaleString("en-US"));
  return `This diff is too long to send: these are the first ${part} of ${whole} lines. More files can be missing, and the last one can be incomplete.`;
}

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

function verificationTone(status: string): { bg: string; fg: string; label: string } {
  const normalized = status.trim().toLowerCase();
  if (normalized === "passed" || normalized === "verified" || normalized === "ok") {
    return { bg: colors.accentSurface, fg: colors.accent, label: `Verified (${normalized})` };
  }
  if (normalized === "failed" || normalized === "error") {
    return { bg: colors.peachSurface, fg: colors.danger, label: "Verification failed" };
  }
  if (normalized === "stale" || normalized === "unverified") {
    return {
      bg: colors.warningSurface,
      fg: colors.warning,
      label: normalized === "stale" ? "Verification stale" : "Unverified",
    };
  }
  if (normalized === "disabled" || normalized === "not_applicable") {
    return { bg: colors.raised, fg: colors.muted, label: normalized.replace("_", " ") };
  }
  return { bg: colors.lavenderSurface, fg: colors.lavender, label: status || "Unknown" };
}

function policyLabel(policy: EditApprovalPolicy | null): string {
  if (policy === "ask") return "Ask before edits";
  if (policy === "workspace_session") return "Allow workspace edits";
  if (policy === "session") return "Allow all session edits";
  return "Gateway default";
}

function readSnapshotEditPolicy(sessionId: string): EditApprovalPolicy | null {
  const info = appManager.getState().chats[sessionId]?.snapshot?.info as
    Record<string, unknown> | undefined;
  const raw = info?.edit_approval_policy;
  if (raw === "ask" || raw === "workspace_session" || raw === "session") return raw;
  return null;
}

export function ChangesSheet({ visible, sessionId, endpointEpoch, onClose }: ChangesSheetProps) {
  const [tab, setTab] = useState<ChangesTab>("diff");

  // Session diff + verification state
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffResult, setDiffResult] = useState<RollbackSessionDiffResult | null>(null);
  const [diffUnavailable, setDiffUnavailable] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [verification, setVerification] = useState<NonNullable<
    VerificationStatusResult["verification"]
  > | null>(null);

  // Quick git status state
  const [gitBusy, setGitBusy] = useState(false);
  const [gitOutput, setGitOutput] = useState<ShellExecResult | null>(null);
  const [gitError, setGitError] = useState<string | null>(null);

  // Away-Mode Edit Guardrail state
  const [editPolicy, setEditPolicy] = useState<EditApprovalPolicy | null>(null);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [policyNotice, setPolicyNotice] = useState<string | null>(null);

  // Checkpoints state
  const [checkpointsLoading, setCheckpointsLoading] = useState(false);
  const [checkpointsEnabled, setCheckpointsEnabled] = useState(true);
  const [checkpoints, setCheckpoints] = useState<RollbackCheckpoint[]>([]);
  const [checkpointsUnavailable, setCheckpointsUnavailable] = useState(false);
  const [checkpointsError, setCheckpointsError] = useState<string | null>(null);

  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [checkpointDiffLoading, setCheckpointDiffLoading] = useState(false);
  const [checkpointDiff, setCheckpointDiff] = useState<RollbackDiffResult | null>(null);
  const [checkpointDiffError, setCheckpointDiffError] = useState<string | null>(null);

  const [confirmRestoreHash, setConfirmRestoreHash] = useState<string | null>(null);
  const [restoringHash, setRestoringHash] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);

  const visibleRef = useRef(visible);
  const sessionRef = useRef(sessionId);
  const epochRef = useRef(endpointEpoch);

  const diffSeqRef = useRef(0);
  const gitSeqRef = useRef(0);
  const policySeqRef = useRef(0);
  const listSeqRef = useRef(0);
  const inspectSeqRef = useRef(0);
  const restoreSeqRef = useRef(0);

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

  const loadSessionDiff = useCallback(async () => {
    const seq = ++diffSeqRef.current;
    const targetSession = sessionId;
    const targetEpoch = endpointEpoch;

    setDiffLoading(true);
    setDiffError(null);
    setDiffUnavailable(false);

    const [diffSettled, verifySettled] = await Promise.allSettled([
      appManager.request<RollbackSessionDiffResult>("rollback.session_diff", {
        session_id: targetSession,
      }),
      appManager.request<VerificationStatusResult>("verification.status", {
        session_id: targetSession,
      }),
    ]);

    if (diffSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;

    if (diffSettled.status === "fulfilled") {
      setDiffResult(diffSettled.value ?? null);
    } else if (isMethodNotFound(diffSettled.reason)) {
      setDiffUnavailable(true);
      setDiffResult(null);
    } else {
      setDiffError(errorMessage(diffSettled.reason, "Could not load session diff."));
    }

    if (verifySettled.status === "fulfilled") {
      setVerification(verifySettled.value?.verification ?? null);
    } else {
      setVerification(null);
    }

    setDiffLoading(false);
  }, [endpointEpoch, isCurrent, sessionId]);

  const loadCheckpoints = useCallback(async () => {
    const seq = ++listSeqRef.current;
    const targetSession = sessionId;
    const targetEpoch = endpointEpoch;

    setCheckpointsLoading(true);
    setCheckpointsError(null);
    setCheckpointsUnavailable(false);

    try {
      const result = await appManager.request<RollbackListResult>("rollback.list", {
        session_id: targetSession,
      });
      if (listSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      setCheckpointsEnabled(result?.enabled !== false);
      setCheckpoints(Array.isArray(result?.checkpoints) ? result.checkpoints : []);
    } catch (error) {
      if (listSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      if (isMethodNotFound(error)) {
        setCheckpointsUnavailable(true);
        setCheckpoints([]);
      } else {
        setCheckpointsError(errorMessage(error, "Could not load checkpoints."));
      }
    } finally {
      if (listSeqRef.current === seq && isCurrent(targetSession, targetEpoch)) {
        setCheckpointsLoading(false);
      }
    }
  }, [endpointEpoch, isCurrent, sessionId]);

  useEffect(() => {
    diffSeqRef.current += 1;
    gitSeqRef.current += 1;
    policySeqRef.current += 1;
    listSeqRef.current += 1;
    inspectSeqRef.current += 1;
    restoreSeqRef.current += 1;
    setDiffLoading(false);
    setGitBusy(false);
    setPolicyBusy(false);
    setCheckpointsLoading(false);
    setCheckpointDiffLoading(false);
    setRestoringHash(null);
    setConfirmRestoreHash(null);

    if (!visible) {
      return;
    }
    setTab("diff");
    setDiffResult(null);
    setVerification(null);
    setGitOutput(null);
    setGitError(null);
    setPolicyNotice(null);
    setEditPolicy(readSnapshotEditPolicy(sessionId));
    setCheckpoints([]);
    setSelectedHash(null);
    setCheckpointDiff(null);
    setCheckpointDiffError(null);
    setRestoreNotice(null);
    void loadSessionDiff();
  }, [visible, sessionId, endpointEpoch, loadSessionDiff]);

  useEffect(() => {
    if (!visible || tab !== "checkpoints") return;
    void loadCheckpoints();
  }, [visible, tab, loadCheckpoints]);

  const handleRunGitStatus = async () => {
    if (gitBusy || !isCurrent(sessionId, endpointEpoch)) return;
    const seq = ++gitSeqRef.current;
    const targetSession = sessionId;
    const targetEpoch = endpointEpoch;

    setGitBusy(true);
    setGitError(null);

    try {
      const result = await appManager.request<ShellExecResult>("shell.exec", {
        session_id: targetSession,
        command: "git status",
      });
      if (gitSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      setGitOutput(result ?? { stdout: "", stderr: "", code: 0 });
    } catch (error) {
      if (gitSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      if (isMethodNotFound(error)) {
        setGitError("Shell execution is not supported by this gateway.");
      } else {
        setGitError(errorMessage(error, "Could not run git status."));
      }
    } finally {
      if (gitSeqRef.current === seq && isCurrent(targetSession, targetEpoch)) {
        setGitBusy(false);
      }
    }
  };

  const handleToggleGuardrail = async (enableGuardrail: boolean) => {
    if (policyBusy || !isCurrent(sessionId, endpointEpoch)) return;
    const seq = ++policySeqRef.current;
    const targetSession = sessionId;
    const targetEpoch = endpointEpoch;
    const nextPolicy: EditApprovalPolicy = enableGuardrail ? "ask" : "workspace_session";

    setPolicyBusy(true);
    setPolicyNotice(null);

    try {
      await appManager.mutate(targetSession, "edit_policy", { policy: nextPolicy });
      if (policySeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      setEditPolicy(nextPolicy);
      setPolicyNotice(
        enableGuardrail
          ? "Guardrail enabled: Hermes will ask before editing files."
          : "Guardrail relaxed: workspace edits allowed for this session.",
      );
    } catch (error) {
      if (policySeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      if (isMethodNotFound(error)) {
        setPolicyNotice("Edit policy mutation is not supported by this gateway.");
      } else {
        setPolicyNotice(errorMessage(error, "Could not update edit guardrail."));
      }
    } finally {
      if (policySeqRef.current === seq && isCurrent(targetSession, targetEpoch)) {
        setPolicyBusy(false);
      }
    }
  };

  const handleInspectCheckpoint = async (hash: string) => {
    if (!hash || !isCurrent(sessionId, endpointEpoch)) return;
    if (selectedHash === hash) {
      inspectSeqRef.current += 1;
      setSelectedHash(null);
      setCheckpointDiff(null);
      setCheckpointDiffError(null);
      setCheckpointDiffLoading(false);
      setConfirmRestoreHash(null);
      return;
    }

    const seq = ++inspectSeqRef.current;
    const targetSession = sessionId;
    const targetEpoch = endpointEpoch;

    setSelectedHash(hash);
    setConfirmRestoreHash(null);
    setCheckpointDiff(null);
    setCheckpointDiffError(null);
    setCheckpointDiffLoading(true);

    try {
      const result = await appManager.request<RollbackDiffResult>("rollback.diff", {
        session_id: targetSession,
        hash,
      });
      if (inspectSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      setCheckpointDiff(result ?? null);
    } catch (error) {
      if (inspectSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      if (isMethodNotFound(error)) {
        setCheckpointDiffError("Checkpoint diff is not supported by this gateway.");
      } else {
        setCheckpointDiffError(errorMessage(error, "Could not load checkpoint diff."));
      }
    } finally {
      if (inspectSeqRef.current === seq && isCurrent(targetSession, targetEpoch)) {
        setCheckpointDiffLoading(false);
      }
    }
  };

  const handleRestoreCheckpoint = async (hash: string) => {
    if (!hash || restoringHash || !isCurrent(sessionId, endpointEpoch)) return;
    const seq = ++restoreSeqRef.current;
    const targetSession = sessionId;
    const targetEpoch = endpointEpoch;

    setRestoringHash(hash);
    setRestoreNotice(null);

    try {
      const result = await appManager.request<RollbackRestoreResult>("rollback.restore", {
        session_id: targetSession,
        hash,
      });
      if (restoreSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      setConfirmRestoreHash(null);
      if (result?.success === false) {
        setRestoreNotice(result.error || result.reason || "Checkpoint restore did not complete.");
      } else {
        const filesCount = Array.isArray(result?.restored_files)
          ? result.restored_files.length
          : null;
        const shortHash = (result?.restored_to || hash).slice(0, 8);
        setRestoreNotice(
          filesCount !== null
            ? `Restored to ${shortHash} (${filesCount} file${filesCount === 1 ? "" : "s"}).`
            : `Restored to ${shortHash}.`,
        );
        void loadCheckpoints();
        void loadSessionDiff();
      }
    } catch (error) {
      if (restoreSeqRef.current !== seq || !isCurrent(targetSession, targetEpoch)) return;
      if (isMethodNotFound(error)) {
        setRestoreNotice("Checkpoint restore is not supported by this gateway.");
      } else {
        setRestoreNotice(errorMessage(error, "Could not restore checkpoint."));
      }
    } finally {
      if (restoreSeqRef.current === seq && isCurrent(targetSession, targetEpoch)) {
        setRestoringHash(null);
      }
    }
  };

  const guardrailEnabled = editPolicy === "ask";
  const verifyPill = verification?.status ? verificationTone(verification.status) : null;

  return (
    <Sheet
      visible={visible}
      title="Changes & Review"
      onClose={onClose}
      onBack={confirmRestoreHash ? () => setConfirmRestoreHash(null) : undefined}
      closeDisabled={restoringHash !== null}
    >
      <View style={styles.tabBar}>
        {(
          [
            { id: "diff", label: "Session diff" },
            { id: "checkpoints", label: "Checkpoints" },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setTab(item.id)}
              style={[styles.tabButton, active && styles.tabButtonActive]}
            >
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {tab === "diff" ? (
          <>
            {verifyPill && (
              <Card style={styles.sectionCard}>
                <View style={styles.rowBetween}>
                  <Text style={ui.label}>Verification</Text>
                  <View style={[styles.badge, { backgroundColor: verifyPill.bg }]}>
                    <Text style={[styles.badgeText, { color: verifyPill.fg }]}>
                      {verifyPill.label}
                    </Text>
                  </View>
                </View>
                {!!verification?.evidence?.command && (
                  <Text style={styles.monoLine} numberOfLines={2}>
                    $ {verification.evidence.command}
                  </Text>
                )}
                {!!verification?.evidence?.output_summary && (
                  <Text style={ui.muted} numberOfLines={3}>
                    {verification.evidence.output_summary}
                  </Text>
                )}
              </Card>
            )}

            <Card style={styles.sectionCard}>
              <View style={styles.rowBetween}>
                <Text style={ui.label}>Session diff</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Refresh session diff"
                  disabled={diffLoading}
                  onPress={() => void loadSessionDiff()}
                  style={({ pressed }) => [
                    styles.iconBtn,
                    pressed && { opacity: 0.7 },
                    diffLoading && { opacity: 0.5 },
                  ]}
                >
                  <Ionicons name="refresh" size={16} color={colors.muted} />
                </Pressable>
              </View>

              {diffLoading && !diffResult ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator color={colors.accent} />
                  <Text style={ui.muted}>Loading workspace diff…</Text>
                </View>
              ) : diffUnavailable ? (
                <Text style={ui.muted}>Session diff is not supported by this gateway version.</Text>
              ) : diffError ? (
                <View style={styles.gap8}>
                  <Text style={[ui.text, { color: colors.danger }]}>{diffError}</Text>
                  <Button secondary label="Retry" onPress={() => void loadSessionDiff()} />
                </View>
              ) : !diffResult || !diffResult.enabled ? (
                <Text style={ui.muted}>
                  Checkpoints are disabled for this session, so no session diff is tracked.
                </Text>
              ) : diffResult.error ? (
                <Text style={[ui.muted, { color: colors.danger }]}>{diffResult.error}</Text>
              ) : diffResult.empty || !diffResult.diff?.trim() ? (
                <Text style={ui.muted}>No uncommitted workspace changes in this session.</Text>
              ) : (
                <View style={styles.gap10}>
                  {!!diffResult.stat?.trim() && (
                    <Text selectable style={styles.statBlock}>
                      {diffResult.stat.trim()}
                    </Text>
                  )}
                  <DiffView
                    diff={diffResult.diff}
                    notice={sessionDiffNotice(diffResult)}
                    defaultExpanded
                  />
                </View>
              )}
            </Card>

            <Card style={styles.sectionCard}>
              <View style={styles.rowBetween}>
                <Text style={ui.label}>Quick git status</Text>
                {gitOutput && (
                  <Text
                    style={[
                      styles.exitCode,
                      { color: gitOutput.code === 0 ? colors.accent : colors.danger },
                    ]}
                  >
                    exit {gitOutput.code}
                  </Text>
                )}
              </View>
              <Button
                secondary
                label={gitBusy ? "Running git status…" : "Run git status"}
                disabled={gitBusy}
                onPress={() => void handleRunGitStatus()}
              />
              {!!gitError && <Text style={[ui.muted, { color: colors.danger }]}>{gitError}</Text>}
              {gitOutput && (
                <View style={styles.terminalBox}>
                  <Text selectable style={styles.terminalText}>
                    {[gitOutput.stdout?.trim(), gitOutput.stderr?.trim()]
                      .filter(Boolean)
                      .join("\n") || "(working tree clean)"}
                  </Text>
                </View>
              )}
            </Card>

            <Card style={styles.sectionCard}>
              <View style={styles.rowBetween}>
                <View style={styles.flexText}>
                  <Text style={ui.label}>Away-mode edit guardrail</Text>
                  <Text style={styles.guardrailSub}>Current policy: {policyLabel(editPolicy)}</Text>
                </View>
                <Switch
                  accessibilityLabel="Away-mode edit guardrail"
                  style={ui.switch}
                  value={guardrailEnabled}
                  disabled={policyBusy}
                  onValueChange={(next) => void handleToggleGuardrail(next)}
                  trackColor={{ false: colors.raised, true: colors.accentSurface }}
                  thumbColor={guardrailEnabled ? colors.accent : colors.muted}
                />
              </View>
              <Text style={ui.muted}>
                When enabled, Hermes pauses for your approval before editing workspace files.
              </Text>
              {!!policyNotice && (
                <Text accessibilityLiveRegion="polite" style={styles.noticeText}>
                  {policyNotice}
                </Text>
              )}
            </Card>
          </>
        ) : (
          <>
            {!!restoreNotice && (
              <Card style={styles.noticeCard}>
                <Text accessibilityLiveRegion="polite" style={styles.noticeText}>
                  {restoreNotice}
                </Text>
              </Card>
            )}

            <Card style={styles.sectionCard}>
              <View style={styles.rowBetween}>
                <Text style={ui.label}>Checkpoints</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Refresh checkpoints"
                  disabled={checkpointsLoading}
                  onPress={() => void loadCheckpoints()}
                  style={({ pressed }) => [
                    styles.iconBtn,
                    pressed && { opacity: 0.7 },
                    checkpointsLoading && { opacity: 0.5 },
                  ]}
                >
                  <Ionicons name="refresh" size={16} color={colors.muted} />
                </Pressable>
              </View>

              {checkpointsLoading && checkpoints.length === 0 ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator color={colors.accent} />
                  <Text style={ui.muted}>Loading checkpoints…</Text>
                </View>
              ) : checkpointsUnavailable ? (
                <Text style={ui.muted}>Checkpoints are not supported by this gateway version.</Text>
              ) : checkpointsError ? (
                <View style={styles.gap8}>
                  <Text style={[ui.text, { color: colors.danger }]}>{checkpointsError}</Text>
                  <Button secondary label="Retry" onPress={() => void loadCheckpoints()} />
                </View>
              ) : !checkpointsEnabled ? (
                <Text style={ui.muted}>Checkpoints are disabled for this session.</Text>
              ) : checkpoints.length === 0 ? (
                <Text style={ui.muted}>No checkpoints recorded for this session yet.</Text>
              ) : (
                <View style={styles.gap10}>
                  {checkpoints.map((cp, index) => {
                    const hash = cp.hash || "";
                    const shortHash = hash ? hash.slice(0, 8) : `#${index + 1}`;
                    const isSelected = Boolean(hash && selectedHash === hash);
                    const isConfirming = Boolean(hash && confirmRestoreHash === hash);
                    const isRestoring = Boolean(hash && restoringHash === hash);

                    return (
                      <View
                        key={hash || `cp-${index}`}
                        style={[styles.checkpointCard, isSelected && styles.checkpointCardActive]}
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Inspect checkpoint ${shortHash}`}
                          accessibilityState={{ expanded: isSelected }}
                          disabled={!hash}
                          onPress={() => void handleInspectCheckpoint(hash)}
                          style={({ pressed }) => [
                            styles.checkpointHeader,
                            pressed && { opacity: 0.75 },
                          ]}
                        >
                          <View style={styles.flexText}>
                            <View style={styles.checkpointTopRow}>
                              <Text style={styles.hashPill}>{shortHash}</Text>
                              {!!cp.timestamp && (
                                <Text style={styles.timestamp} numberOfLines={1}>
                                  {cp.timestamp}
                                </Text>
                              )}
                            </View>
                            <Text style={ui.text} numberOfLines={2}>
                              {cp.message?.trim() || "Workspace checkpoint"}
                            </Text>
                          </View>
                          <Ionicons
                            name={isSelected ? "chevron-up" : "chevron-down"}
                            size={18}
                            color={colors.muted}
                          />
                        </Pressable>

                        {isSelected && (
                          <View style={styles.checkpointBody}>
                            {checkpointDiffLoading ? (
                              <View style={styles.inlineLoading}>
                                <ActivityIndicator size="small" color={colors.accent} />
                                <Text style={ui.muted}>Loading checkpoint diff…</Text>
                              </View>
                            ) : checkpointDiffError ? (
                              <Text style={[ui.muted, { color: colors.danger }]}>
                                {checkpointDiffError}
                              </Text>
                            ) : checkpointDiff?.diff?.trim() ? (
                              <View style={styles.gap8}>
                                {!!checkpointDiff.stat?.trim() && (
                                  <Text selectable style={styles.statBlock}>
                                    {checkpointDiff.stat.trim()}
                                  </Text>
                                )}
                                <DiffView
                                  diff={checkpointDiff.diff}
                                  notice={
                                    [...checkpointDiff.diff].length === CHECKPOINT_DIFF_LENGTH
                                      ? "Hermes sends only the start of a long checkpoint diff. More files can be missing, and the last one can be incomplete."
                                      : undefined
                                  }
                                  compact
                                />
                              </View>
                            ) : (
                              <Text style={ui.muted}>
                                No file differences from this checkpoint.
                              </Text>
                            )}

                            {isConfirming ? (
                              <View style={styles.confirmBox}>
                                <Text style={[ui.text, { color: colors.warning }]}>
                                  Restore workspace to {shortHash}? Later edits may be overwritten.
                                </Text>
                                <View style={styles.confirmActions}>
                                  <View style={styles.flexText}>
                                    <Button
                                      secondary
                                      label="Cancel"
                                      disabled={isRestoring}
                                      onPress={() => setConfirmRestoreHash(null)}
                                    />
                                  </View>
                                  <View style={styles.flexText}>
                                    <Button
                                      label={isRestoring ? "Restoring…" : "Confirm restore"}
                                      disabled={isRestoring}
                                      onPress={() => void handleRestoreCheckpoint(hash)}
                                    />
                                  </View>
                                </View>
                              </View>
                            ) : (
                              <Button
                                secondary
                                label={isRestoring ? "Restoring…" : "Restore checkpoint"}
                                disabled={restoringHash !== null}
                                onPress={() => {
                                  setRestoreNotice(null);
                                  setConfirmRestoreHash(hash);
                                }}
                              />
                            )}
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}
            </Card>
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 10,
  },
  tabButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: colors.raised,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  tabButtonActive: {
    backgroundColor: colors.accent,
  },
  tabLabel: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "700",
  },
  tabLabelActive: {
    color: colors.ink,
  },
  scroll: {
    flexShrink: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingBottom: 24,
    gap: 12,
  },
  sectionCard: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  noticeCard: {
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  flexText: {
    flex: 1,
  },
  gap8: {
    gap: 8,
  },
  gap10: {
    gap: 10,
  },
  centerBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 24,
    gap: 8,
  },
  iconBtn: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.raised,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: "700",
  },
  monoLine: {
    color: colors.text,
    fontFamily: MONO_FONT,
    fontSize: 12,
  },
  statBlock: {
    color: colors.muted,
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  exitCode: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: "700",
  },
  terminalBox: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  terminalText: {
    color: colors.text,
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 18,
  },
  guardrailSub: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "600",
    marginTop: 2,
  },
  noticeText: {
    color: colors.accent,
    fontSize: 13,
  },
  checkpointCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    overflow: "hidden",
  },
  checkpointCardActive: {
    borderColor: colors.accent,
  },
  checkpointHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
  },
  checkpointTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  hashPill: {
    color: colors.lavender,
    backgroundColor: colors.lavenderSurface,
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    fontWeight: "700",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: "hidden",
  },
  timestamp: {
    color: colors.muted,
    fontSize: 12,
    flex: 1,
  },
  checkpointBody: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    padding: 12,
    gap: 10,
    backgroundColor: colors.bg,
  },
  inlineLoading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
  },
  confirmBox: {
    gap: 10,
    backgroundColor: colors.warningSurface,
    borderRadius: 12,
    padding: 12,
  },
  confirmActions: {
    flexDirection: "row",
    gap: 10,
  },
});
