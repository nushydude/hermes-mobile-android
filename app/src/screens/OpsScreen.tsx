import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { actionHaptic } from "../components/haptics";
import {
  buildSessionStopConfirmation,
  canApproveRoomAction,
  formatCronToggleError,
  formatRoomActionPreview,
  formatRoomMemberDisplay,
  formatSessionLabel,
} from "../components/opsHelpers";
import { CommandRiskFor } from "../components/CommandRisk";
import { Sheet } from "../components/Sheet";
import { Button, Card } from "../components/UI";
import { appManager, useAppStore } from "../state";
import {
  opsStore,
  useOpsStore,
  type OpsCronJob,
  type OpsMcpServer,
  type OpsMcpTestResult,
  type OpsProcess,
  type OpsUsage,
  type OpsUsageBar,
} from "../state/opsStore";
import {
  approvalFlightKey,
  projectsStore,
  useProjectsStore,
  type GroupItem,
} from "../state/projectsStore";
import { colors, spacing } from "../theme";

type IconName = ComponentProps<typeof Ionicons>["name"];

export type OpsTabId = "cron" | "processes" | "usage" | "mcp" | "rooms";

const tabs = [
  {
    id: "cron",
    label: "Cron",
    icon: "time-outline",
    color: colors.lavender,
    surface: colors.lavenderSurface,
  },
  {
    id: "processes",
    label: "Processes",
    icon: "terminal-outline",
    color: colors.accent,
    surface: colors.accentSurface,
  },
  {
    id: "usage",
    label: "Usage",
    icon: "stats-chart-outline",
    color: colors.peach,
    surface: colors.peachSurface,
  },
  {
    id: "mcp",
    label: "MCP",
    icon: "extension-puzzle-outline",
    color: colors.warning,
    surface: colors.warningSurface,
  },
  {
    id: "rooms",
    label: "Rooms",
    icon: "people-outline",
    color: colors.accent,
    surface: colors.accentSurface,
  },
] as const satisfies ReadonlyArray<{
  id: OpsTabId;
  label: string;
  icon: IconName;
  color: string;
  surface: string;
}>;

function formatUptime(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.floor(seconds);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours}h ${remMins}m`;
}

function confirmAction(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void,
) {
  if (Platform.OS === "web") {
    const confirmed =
      typeof globalThis.confirm === "function"
        ? globalThis.confirm(`${title}\n\n${message}`)
        : true;
    if (confirmed) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: confirmLabel, style: "destructive", onPress: onConfirm },
  ]);
}

function notifyError(title: string, error: unknown) {
  const message = error instanceof Error && error.message ? error.message : "Action failed.";
  if (Platform.OS === "web") {
    globalThis.alert?.(`${title}\n\n${message}`);
    return;
  }
  Alert.alert(title, message);
}

export function OpsScreen({
  onBack,
  initialTab = "cron",
}: {
  onBack: () => void;
  initialTab?: OpsTabId;
}) {
  const [tab, setTab] = useState<OpsTabId>(initialTab);
  const ops = useOpsStore();
  const projects = useProjectsStore();
  const connection = useAppStore((s) => s.connection);
  const sessions = useAppStore((s) => s.sessions);
  const endpointEpoch = useAppStore(() => appManager.getEndpointEpoch());
  const { fontScale, width } = useWindowDimensions();
  const wrapTabs = width < 400 || fontScale > 1.15;
  const isRefreshing = ops.refreshing || projects.refreshing;
  const activeError = tab === "rooms" ? projects.error : ops.error;

  useEffect(() => {
    if (connection !== "ready") return;
    void opsStore.refresh(endpointEpoch);
    void projectsStore.refresh(endpointEpoch);
  }, [endpointEpoch, connection]);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

  const handleRefresh = () => {
    actionHaptic();
    const epoch = appManager.getEndpointEpoch();
    void opsStore.refresh(epoch);
    void projectsStore.refresh(epoch);
  };

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to home"
            onPress={onBack}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          >
            <Ionicons name="chevron-back" size={23} color={colors.lavender} />
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>
            Ops
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh ops"
            accessibilityState={{ disabled: isRefreshing }}
            disabled={isRefreshing}
            onPress={handleRefresh}
            style={({ pressed }) => [
              styles.refreshBtn,
              isRefreshing && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            {isRefreshing ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="refresh-outline" size={21} color={colors.accent} />
            )}
          </Pressable>
        </View>

        <View accessibilityRole="tablist" style={styles.tabs}>
          {tabs.map((item) => {
            const selected = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityLabel={item.label}
                aria-selected={selected}
                onPress={() => {
                  if (selected) return;
                  actionHaptic();
                  setTab(item.id);
                }}
                style={({ pressed }) => [
                  styles.tab,
                  wrapTabs && styles.wrappedTab,
                  selected && { backgroundColor: item.surface, borderColor: item.color },
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons name={item.icon} size={19} color={item.color} />
                <Text style={[styles.tabLabel, selected && { color: item.color }]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView
        key={`${tab}:${endpointEpoch}`}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {activeError && (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
            <Text style={styles.errorBannerText}>{activeError}</Text>
          </View>
        )}

        {tab === "cron" && (
          <CronTab jobs={ops.cronJobs} cronError={ops.cronError} refreshing={ops.refreshing} />
        )}
        {tab === "processes" && (
          <ProcessesTab
            processes={ops.processes}
            sessions={sessions}
            stale={ops.processesStale}
            inventoryPartial={ops.processesInventoryPartial}
            processesNotice={ops.processesNotice}
            refreshing={ops.refreshing}
          />
        )}
        {tab === "usage" && <UsageTab usage={ops.usage} refreshing={ops.refreshing} />}
        {tab === "mcp" && (
          <McpTab
            servers={ops.mcpServers}
            testResults={ops.mcpTestResults}
            refreshing={ops.refreshing}
          />
        )}
        {tab === "rooms" && (
          <RoomsTab
            groups={projects.groups}
            inFlightApprovalKeys={projects.inFlightApprovalKeys}
            refreshing={projects.refreshing}
          />
        )}
      </ScrollView>
    </View>
  );
}

function SectionCard({
  title,
  icon,
  color,
  surface,
  badge,
  children,
}: {
  title: string;
  icon: IconName;
  color: string;
  surface: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card style={styles.card}>
      <View style={styles.cardHeading}>
        <View style={[styles.iconTile, { backgroundColor: surface }]}>
          <Ionicons name={icon} size={20} color={color} />
        </View>
        <Text accessibilityRole="header" style={styles.cardTitle} numberOfLines={2}>
          {title}
        </Text>
        {badge}
      </View>
      {children}
    </Card>
  );
}

function EmptyCard({
  icon,
  color,
  surface,
  title,
  description,
}: {
  icon: IconName;
  color: string;
  surface: string;
  title: string;
  description: string;
}) {
  return (
    <SectionCard title={title} icon={icon} color={color} surface={surface}>
      <Text style={styles.description}>{description}</Text>
    </SectionCard>
  );
}

function CronTab({
  jobs,
  cronError,
  refreshing,
}: {
  jobs: OpsCronJob[];
  cronError: string | null;
  refreshing: boolean;
}) {
  const [busyMap, setBusyMap] = useState<Record<string, "run" | "toggle">>({});
  const [noticeMap, setNoticeMap] = useState<Record<string, string>>({});
  const [toggleErrorMap, setToggleErrorMap] = useState<
    Record<string, { message: string; targetEnabled: boolean }>
  >({});

  const runToggle = (job: OpsCronJob, targetEnabled: boolean) => {
    actionHaptic();
    setBusyMap((prev) => ({ ...prev, [job.jobId]: "toggle" }));
    setToggleErrorMap((prev) => {
      const next = { ...prev };
      delete next[job.jobId];
      return next;
    });
    const epoch = appManager.getEndpointEpoch();
    void opsStore
      .toggleCronJob(job.jobId, targetEnabled, epoch)
      .then(() => {
        if (appManager.getEndpointEpoch() !== epoch) return;
        setNoticeMap((prev) => ({
          ...prev,
          [job.jobId]: targetEnabled ? "Job resumed" : "Job paused",
        }));
      })
      .catch((err) => {
        if (appManager.getEndpointEpoch() !== epoch) return;
        setNoticeMap((prev) => {
          const next = { ...prev };
          delete next[job.jobId];
          return next;
        });
        setToggleErrorMap((prev) => ({
          ...prev,
          [job.jobId]: {
            message: formatCronToggleError(err, targetEnabled),
            targetEnabled,
          },
        }));
      })
      .finally(() => {
        setBusyMap((prev) => {
          const next = { ...prev };
          delete next[job.jobId];
          return next;
        });
      });
  };

  if (jobs.length === 0) {
    return (
      <>
        {cronError && (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
            <Text style={styles.errorBannerText}>{cronError}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading scheduled jobs"
              onPress={() => {
                actionHaptic();
                void opsStore.refresh(appManager.getEndpointEpoch());
              }}
              style={({ pressed }) => [styles.inlineRetryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.inlineRetryText}>Retry</Text>
            </Pressable>
          </View>
        )}
        <EmptyCard
          icon="time-outline"
          color={colors.lavender}
          surface={colors.lavenderSurface}
          title={refreshing ? "Loading scheduled jobs..." : "No scheduled jobs"}
          description="Cron jobs configured on this gateway will appear here so you can trigger, pause, or resume them."
        />
      </>
    );
  }

  return (
    <>
      {cronError && (
        <View style={styles.errorBanner}>
          <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
          <Text style={styles.errorBannerText}>{cronError}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading scheduled jobs"
            onPress={() => {
              actionHaptic();
              void opsStore.refresh(appManager.getEndpointEpoch());
            }}
            style={({ pressed }) => [styles.inlineRetryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.inlineRetryText}>Retry</Text>
          </Pressable>
        </View>
      )}
      {jobs.map((job) => {
        const busy = busyMap[job.jobId];
        const notice = noticeMap[job.jobId];
        const toggleError = toggleErrorMap[job.jobId];
        return (
          <SectionCard
            key={job.jobId}
            title={job.name}
            icon="time-outline"
            color={colors.lavender}
            surface={colors.lavenderSurface}
            badge={
              <View
                style={[styles.badge, job.enabled ? styles.badgeEnabled : styles.badgeDisabled]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    { color: job.enabled ? colors.accent : colors.warning },
                  ]}
                >
                  {job.enabled ? "Enabled" : "Paused"}
                </Text>
              </View>
            }
          >
            <View style={styles.metaList}>
              <Text style={styles.monoMeta}>Schedule: {job.schedule}</Text>
              {job.lastStatus && (
                <Text style={styles.description}>
                  Last run: {job.lastStatus}
                  {job.lastRunAt ? ` (${job.lastRunAt})` : ""}
                </Text>
              )}
              {job.nextRunAt && <Text style={styles.description}>Next run: {job.nextRunAt}</Text>}
              {job.promptPreview && (
                <Text style={styles.previewText} numberOfLines={2}>
                  {job.promptPreview}
                </Text>
              )}
              {job.lastError && <Text style={styles.errorText}>{job.lastError}</Text>}
              {toggleError && (
                <View style={styles.testBannerFail}>
                  <View style={styles.inlineErrorRow}>
                    <Ionicons name="alert-circle-outline" size={17} color={colors.danger} />
                    <Text style={styles.inlineErrorText}>{toggleError.message}</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Retry ${toggleError.targetEnabled ? "resuming" : "pausing"} ${job.name}`}
                      disabled={Boolean(busy)}
                      onPress={() => runToggle(job, toggleError.targetEnabled)}
                      style={({ pressed }) => [
                        styles.inlineRetryBtn,
                        Boolean(busy) && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.inlineRetryText}>Retry</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              {notice && <Text style={styles.noticeText}>{notice}</Text>}
            </View>

            <View style={styles.actionRow}>
              <View style={styles.actionItem}>
                <Button
                  label={busy === "run" ? "Running..." : "Run now"}
                  disabled={Boolean(busy)}
                  onPress={() => {
                    actionHaptic();
                    setBusyMap((prev) => ({ ...prev, [job.jobId]: "run" }));
                    const epoch = appManager.getEndpointEpoch();
                    void opsStore
                      .runCronJob(job.jobId, epoch)
                      .then((res) => {
                        if (appManager.getEndpointEpoch() !== epoch) return;
                        setNoticeMap((prev) => ({
                          ...prev,
                          [job.jobId]:
                            res === null
                              ? "Cron run is unavailable on this gateway."
                              : res.admissionId
                                ? `Triggered (${res.admissionId})`
                                : "Run requested",
                        }));
                      })
                      .catch((err) => {
                        if (appManager.getEndpointEpoch() !== epoch) return;
                        notifyError("Could not run job", err);
                      })
                      .finally(() => {
                        setBusyMap((prev) => {
                          const next = { ...prev };
                          delete next[job.jobId];
                          return next;
                        });
                      });
                  }}
                />
              </View>
              <View style={styles.actionItem}>
                <Button
                  secondary
                  label={busy === "toggle" ? "Updating..." : job.enabled ? "Pause" : "Resume"}
                  disabled={Boolean(busy)}
                  onPress={() => runToggle(job, !job.enabled)}
                />
              </View>
            </View>
          </SectionCard>
        );
      })}
    </>
  );
}

function ProcessesTab({
  processes,
  sessions,
  stale,
  inventoryPartial,
  processesNotice,
  refreshing,
}: {
  processes: OpsProcess[];
  sessions: Array<{ id: string; title?: string | null }>;
  stale: boolean;
  inventoryPartial: boolean;
  processesNotice: string | null;
  refreshing: boolean;
}) {
  const [busyMap, setBusyMap] = useState<Record<string, "stop" | "kill">>({});
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const sessionTitleById = new Map<string, string>();
  for (const session of sessions) {
    if (session.id && typeof session.title === "string" && session.title.trim()) {
      sessionTitleById.set(session.id, session.title.trim());
    }
  }

  const bannerText = actionNotice ?? processesNotice;

  if (processes.length === 0) {
    return (
      <>
        {(stale || inventoryPartial || bannerText) && (
          <View style={stale ? styles.errorBanner : styles.warningBanner}>
            <Ionicons
              name={stale ? "alert-circle-outline" : "information-circle-outline"}
              size={18}
              color={stale ? colors.danger : colors.warning}
            />
            <Text style={stale ? styles.errorBannerText : styles.warningBannerText}>
              {bannerText ??
                (stale
                  ? "Process inventory may be stale."
                  : "Process inventory is partial; additional sessions may have running commands.")}
            </Text>
          </View>
        )}
        <EmptyCard
          icon="terminal-outline"
          color={colors.accent}
          surface={colors.accentSurface}
          title={refreshing ? "Checking background processes..." : "No active processes"}
          description="Background commands and subagent processes running on this gateway will appear here."
        />
      </>
    );
  }

  return (
    <>
      {(stale || inventoryPartial || bannerText) && (
        <View style={stale ? styles.errorBanner : styles.warningBanner}>
          <Ionicons
            name={stale ? "alert-circle-outline" : "information-circle-outline"}
            size={18}
            color={stale ? colors.danger : colors.warning}
          />
          <Text style={stale ? styles.errorBannerText : styles.warningBannerText}>
            {bannerText ??
              (stale
                ? "Process inventory may be stale; refresh before stopping."
                : "Process inventory is partial; additional unlisted processes may exist.")}
          </Text>
          {(stale || inventoryPartial) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh process list"
              onPress={() => {
                actionHaptic();
                void opsStore.refresh(appManager.getEndpointEpoch());
              }}
              style={({ pressed }) => [styles.inlineRetryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.inlineRetryText}>Refresh</Text>
            </Pressable>
          )}
        </View>
      )}
      {processes.map((proc) => {
        const busy = busyMap[proc.id];
        const uptime = formatUptime(proc.uptimeSeconds);
        const sessionTitle = proc.sessionTitle ?? sessionTitleById.get(proc.sessionId);
        const sessionDisplay = formatSessionLabel(proc.sessionId, sessionTitle);
        return (
          <SectionCard
            key={proc.id}
            title={proc.command}
            icon="terminal-outline"
            color={colors.accent}
            surface={colors.accentSurface}
            badge={
              <View style={[styles.badge, styles.badgeEnabled]}>
                <Text style={[styles.badgeText, { color: colors.accent }]}>{proc.status}</Text>
              </View>
            }
          >
            <View style={styles.metaList}>
              <Text style={styles.monoMeta}>Session: {sessionDisplay}</Text>
              <Text style={styles.monoMeta}>
                {proc.pid !== null ? `PID ${proc.pid}` : `ID ${proc.id}`}
                {uptime ? `  •  Up ${uptime}` : ""}
              </Text>
              {proc.cwd && (
                <Text style={styles.description} numberOfLines={1}>
                  Dir: {proc.cwd}
                </Text>
              )}
              {proc.outputPreview && (
                <Text style={styles.previewText} numberOfLines={2}>
                  {proc.outputPreview}
                </Text>
              )}
            </View>

            <View style={styles.actionRow}>
              <View style={styles.actionItem}>
                <Button
                  secondary
                  label={busy === "stop" ? "Stopping session..." : "Stop session processes"}
                  disabled={Boolean(busy)}
                  onPress={() => {
                    const epoch = appManager.getEndpointEpoch();
                    const confirmation = buildSessionStopConfirmation(proc, processes, {
                      inventoryPartial,
                      stale,
                      sessionTitle,
                    });
                    confirmAction(
                      confirmation.title,
                      confirmation.message,
                      confirmation.confirmLabel,
                      () => {
                        if (appManager.getEndpointEpoch() !== epoch) return;
                        actionHaptic();
                        setBusyMap((prev) => ({ ...prev, [proc.id]: "stop" }));
                        void opsStore
                          .stopProcess(proc.id, false, epoch, {
                            expectedSessionId: proc.sessionId,
                            expectedCommand: proc.command,
                          })
                          .then((outcome) => {
                            if (appManager.getEndpointEpoch() !== epoch || !outcome) return;
                            setActionNotice(outcome.message);
                          })
                          .catch((err) => {
                            if (appManager.getEndpointEpoch() !== epoch) return;
                            notifyError("Could not stop session processes", err);
                          })
                          .finally(() => {
                            setBusyMap((prev) => {
                              const next = { ...prev };
                              delete next[proc.id];
                              return next;
                            });
                          });
                      },
                    );
                  }}
                />
              </View>
              <View style={styles.actionItem}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Force kill ${proc.command}`}
                  accessibilityState={{ disabled: Boolean(busy) }}
                  disabled={Boolean(busy)}
                  onPress={() => {
                    const epoch = appManager.getEndpointEpoch();
                    confirmAction(
                      "Force kill process?",
                      `Immediately terminate "${proc.command}"${proc.pid !== null ? ` (PID ${proc.pid})` : ""} in session ${sessionDisplay}?`,
                      "Kill",
                      () => {
                        if (appManager.getEndpointEpoch() !== epoch) return;
                        actionHaptic();
                        setBusyMap((prev) => ({ ...prev, [proc.id]: "kill" }));
                        void opsStore
                          .stopProcess(proc.id, true, epoch, {
                            expectedSessionId: proc.sessionId,
                            expectedCommand: proc.command,
                          })
                          .then((outcome) => {
                            if (appManager.getEndpointEpoch() !== epoch || !outcome) return;
                            setActionNotice(outcome.message);
                          })
                          .catch((err) => {
                            if (appManager.getEndpointEpoch() !== epoch) return;
                            notifyError("Could not kill process", err);
                          })
                          .finally(() => {
                            setBusyMap((prev) => {
                              const next = { ...prev };
                              delete next[proc.id];
                              return next;
                            });
                          });
                      },
                    );
                  }}
                  style={({ pressed }) => [
                    styles.dangerButton,
                    Boolean(busy) && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.dangerButtonText}>
                    {busy === "kill" ? "Killing..." : "Kill"}
                  </Text>
                </Pressable>
              </View>
            </View>
          </SectionCard>
        );
      })}
    </>
  );
}

function UsageBarCard({
  title,
  bar,
  fillColor,
  icon,
  surface,
}: {
  title: string;
  bar: OpsUsageBar;
  fillColor: string;
  icon: IconName;
  surface: string;
}) {
  const fillPct = Math.round(Math.max(0, Math.min(1, bar.fillFraction)) * 100);
  return (
    <SectionCard
      title={title}
      icon={icon}
      color={fillColor}
      surface={surface}
      badge={
        bar.pctUsed !== null ? (
          <View style={[styles.badge, { backgroundColor: surface }]}>
            <Text style={[styles.badgeText, { color: fillColor }]}>
              {Math.round(bar.pctUsed)}% used
            </Text>
          </View>
        ) : undefined
      }
    >
      <View style={styles.barTrack}>
        <View
          style={[
            styles.barFill,
            {
              width: `${fillPct}%`,
              backgroundColor: fillColor,
            },
          ]}
        />
      </View>
      <View style={styles.usageStatsRow}>
        <View style={styles.usageStat}>
          <Text style={styles.usageStatLabel}>Remaining</Text>
          <Text style={[styles.usageStatValue, { color: fillColor }]}>{bar.remainingDisplay}</Text>
        </View>
        <View style={styles.usageStat}>
          <Text style={styles.usageStatLabel}>Spent</Text>
          <Text style={styles.usageStatValue}>{bar.spentDisplay}</Text>
        </View>
        <View style={styles.usageStat}>
          <Text style={styles.usageStatLabel}>Total</Text>
          <Text style={styles.usageStatValue}>{bar.totalDisplay}</Text>
        </View>
      </View>
    </SectionCard>
  );
}

function UsageTab({ usage, refreshing }: { usage: OpsUsage | null; refreshing: boolean }) {
  if (!usage || !usage.available) {
    return (
      <EmptyCard
        icon="stats-chart-outline"
        color={colors.peach}
        surface={colors.peachSurface}
        title={refreshing ? "Loading usage..." : "Usage unavailable"}
        description="Plan and top-up balance meters appear here when billing telemetry is available on the connected gateway."
      />
    );
  }

  return (
    <>
      <SectionCard
        title={usage.planName ? `${usage.planName} plan` : "Account balance"}
        icon="sparkles-outline"
        color={colors.peach}
        surface={colors.peachSurface}
      >
        <View style={styles.metaList}>
          {usage.orgName && <Text style={styles.description}>Workspace: {usage.orgName}</Text>}
          {(usage.totalSpendableDisplay || usage.balanceDisplay) && (
            <Text style={styles.totalSpendable}>
              {usage.totalSpendableDisplay ?? usage.balanceDisplay} spendable
            </Text>
          )}
          {(usage.renewsDisplay || usage.renewsAt) && (
            <Text style={styles.description}>
              {usage.renewsDisplay ?? `Renews ${usage.renewsAt}`}
            </Text>
          )}
        </View>
      </SectionCard>

      {usage.planBar && (
        <UsageBarCard
          title="Plan allowance"
          bar={usage.planBar}
          fillColor={colors.accent}
          icon="leaf-outline"
          surface={colors.accentSurface}
        />
      )}

      {usage.topupBar && (
        <UsageBarCard
          title="Top-up credits"
          bar={usage.topupBar}
          fillColor={colors.lavender}
          icon="wallet-outline"
          surface={colors.lavenderSurface}
        />
      )}
    </>
  );
}

function mcpHealthColor(server: OpsMcpServer): string {
  if (server.disabled) return colors.muted;
  if (server.connected || server.status === "connected") return colors.accent;
  if (server.status === "failed") return colors.danger;
  if (server.needsAuth || server.status === "connecting") return colors.warning;
  return colors.muted;
}

function McpTab({
  servers,
  testResults,
  refreshing,
}: {
  servers: OpsMcpServer[];
  testResults: Record<string, OpsMcpTestResult>;
  refreshing: boolean;
}) {
  const [reloading, setReloading] = useState(false);
  const [reloadNotice, setReloadNotice] = useState<string | null>(null);
  const [testingMap, setTestingMap] = useState<Record<string, boolean>>({});

  return (
    <>
      <Card style={styles.card}>
        <View style={styles.mcpHeaderRow}>
          <View style={styles.mcpHeaderCopy}>
            <Text style={styles.cardTitle}>MCP Runtime</Text>
            <Text style={styles.description}>
              Reload configured MCP servers or run a live tool probe per server.
            </Text>
          </View>
        </View>
        <Button
          label={reloading ? "Reloading MCP..." : "Reload MCP"}
          disabled={reloading}
          onPress={() => {
            const epoch = appManager.getEndpointEpoch();
            confirmAction(
              "Reload MCP servers?",
              "This tears down and rediscovers MCP servers for all live sessions and invalidates prompt caches.",
              "Reload",
              () => {
                if (appManager.getEndpointEpoch() !== epoch) return;
                actionHaptic();
                setReloading(true);
                setReloadNotice(null);
                void opsStore
                  .reloadMcp(epoch)
                  .then((res) => {
                    if (appManager.getEndpointEpoch() !== epoch) return;
                    setReloadNotice(
                      res?.message ??
                        (res
                          ? `MCP reload: ${res.status}`
                          : "MCP reload unavailable on this gateway"),
                    );
                  })
                  .catch((err) => {
                    if (appManager.getEndpointEpoch() !== epoch) return;
                    notifyError("Could not reload MCP", err);
                  })
                  .finally(() => setReloading(false));
              },
            );
          }}
        />
        {reloadNotice && <Text style={styles.noticeText}>{reloadNotice}</Text>}
      </Card>

      {servers.length === 0 ? (
        <EmptyCard
          icon="extension-puzzle-outline"
          color={colors.warning}
          surface={colors.warningSurface}
          title={refreshing ? "Loading MCP servers..." : "No MCP servers"}
          description="Configured and plugin MCP servers will appear here with health status and tool counts."
        />
      ) : (
        servers.map((server) => {
          const dotColor = mcpHealthColor(server);
          const testing = Boolean(testingMap[server.name]);
          const testResult = testResults[server.name];
          return (
            <SectionCard
              key={server.name}
              title={server.name}
              icon="extension-puzzle-outline"
              color={colors.warning}
              surface={colors.warningSurface}
              badge={
                <View style={styles.healthPill}>
                  <View style={[styles.healthDot, { backgroundColor: dotColor }]} />
                  <Text style={[styles.badgeText, { color: dotColor }]}>{server.status}</Text>
                </View>
              }
            >
              <View style={styles.metaList}>
                <Text style={styles.monoMeta}>
                  {server.transport} • {server.tools} {server.tools === 1 ? "tool" : "tools"} •{" "}
                  {server.source}
                  {server.plugin ? ` (${server.plugin})` : ""}
                </Text>
                {server.needsAuth && (
                  <Text style={styles.warningText}>Authentication required</Text>
                )}
              </View>

              {testResult && (
                <View
                  style={[
                    styles.testBanner,
                    testResult.ok ? styles.testBannerOk : styles.testBannerFail,
                  ]}
                >
                  <Ionicons
                    name={testResult.ok ? "checkmark-circle-outline" : "close-circle-outline"}
                    size={17}
                    color={testResult.ok ? colors.accent : colors.danger}
                  />
                  <Text
                    style={[
                      styles.testBannerText,
                      { color: testResult.ok ? colors.accent : colors.danger },
                    ]}
                  >
                    {testResult.message}
                  </Text>
                </View>
              )}

              <Button
                secondary
                label={testing ? "Testing..." : "Test"}
                disabled={testing}
                onPress={() => {
                  actionHaptic();
                  setTestingMap((prev) => ({ ...prev, [server.name]: true }));
                  const epoch = appManager.getEndpointEpoch();
                  void opsStore.testMcpServer(server.name, epoch).finally(() => {
                    setTestingMap((prev) => {
                      const next = { ...prev };
                      delete next[server.name];
                      return next;
                    });
                  });
                }}
              />
            </SectionCard>
          );
        })
      )}
    </>
  );
}

function roomStatusBadgeStyle(status: string): { bg: string; fg: string } {
  const normalized = status.toLowerCase();
  if (normalized === "blocked" || normalized === "waiting") {
    return { bg: colors.warningSurface, fg: colors.warning };
  }
  if (normalized === "running" || normalized === "active" || normalized === "working") {
    return { bg: colors.accentSurface, fg: colors.accent };
  }
  if (normalized === "stopped" || normalized === "disbanded" || normalized === "error") {
    return { bg: colors.peachSurface, fg: colors.danger };
  }
  return { bg: colors.raised, fg: colors.muted };
}

function RoomsTab({
  groups,
  inFlightApprovalKeys,
  refreshing,
}: {
  groups: GroupItem[];
  inFlightApprovalKeys: string[];
  refreshing: boolean;
}) {
  const [busyMap, setBusyMap] = useState<Record<string, "stop">>({});
  const [noticeMap, setNoticeMap] = useState<Record<string, string>>({});
  const [reviewRoomId, setReviewRoomId] = useState<string | null>(null);
  const [refreshingRoom, setRefreshingRoom] = useState(false);
  const [sheetOutcome, setSheetOutcome] = useState<{
    roomId: string;
    message: string;
    ok: boolean;
  } | null>(null);

  const reviewGroup = reviewRoomId ? (groups.find((g) => g.id === reviewRoomId) ?? null) : null;
  const anySheetSubmitInFlight = reviewGroup
    ? reviewGroup.pendingActions.some((item) =>
        inFlightApprovalKeys.includes(approvalFlightKey(reviewGroup.id, item.actionId)),
      )
    : false;

  const handleRefreshRoom = (roomId: string) => {
    const epoch = appManager.getEndpointEpoch();
    setRefreshingRoom(true);
    void projectsStore
      .refreshGroupState(roomId, epoch)
      .catch((err) => {
        if (appManager.getEndpointEpoch() !== epoch) return;
        setSheetOutcome({
          roomId,
          message:
            err instanceof Error && err.message ? err.message : "Could not refresh room state.",
          ok: false,
        });
      })
      .finally(() => {
        setRefreshingRoom(false);
      });
  };

  if (groups.length === 0) {
    return (
      <EmptyCard
        icon="people-outline"
        color={colors.accent}
        surface={colors.accentSurface}
        title={refreshing ? "Loading rooms..." : "No multi-agent rooms"}
        description="Multi-agent rooms hosted on this gateway will appear here so you can review pending actions or stop active runs."
      />
    );
  }

  return (
    <>
      {groups.map((group) => {
        const busy = busyMap[group.id];
        const notice = noticeMap[group.id];
        const pill = roomStatusBadgeStyle(group.status);
        const canStop = group.status !== "disbanded";
        const hasPending = group.pendingApprovals > 0 || group.pendingActions.length > 0;
        return (
          <SectionCard
            key={group.id}
            title={group.name}
            icon="people-outline"
            color={colors.accent}
            surface={colors.accentSurface}
            badge={
              <View style={[styles.badge, { backgroundColor: pill.bg }]}>
                <Text style={[styles.badgeText, { color: pill.fg }]}>{group.status}</Text>
              </View>
            }
          >
            <View style={styles.metaList}>
              <Text style={styles.monoMeta}>
                {group.memberCount} {group.memberCount === 1 ? "member" : "members"}
              </Text>
              {hasPending && (
                <Text style={styles.warningText}>
                  {group.pendingApprovals} pending{" "}
                  {group.pendingApprovals === 1 ? "approval" : "approvals"}
                </Text>
              )}
              {notice && <Text style={styles.noticeText}>{notice}</Text>}
            </View>

            <View style={styles.actionRow}>
              {hasPending && (
                <View style={styles.actionItem}>
                  <Button
                    label={`Review (${Math.max(group.pendingApprovals, group.pendingActions.length)})`}
                    disabled={Boolean(busy)}
                    onPress={() => {
                      actionHaptic();
                      setSheetOutcome(null);
                      setReviewRoomId(group.id);
                      handleRefreshRoom(group.id);
                    }}
                  />
                </View>
              )}
              {canStop && (
                <View style={styles.actionItem}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Stop ${group.name}`}
                    accessibilityState={{ disabled: Boolean(busy) }}
                    disabled={Boolean(busy)}
                    onPress={() => {
                      const epoch = appManager.getEndpointEpoch();
                      confirmAction(
                        "Stop room?",
                        `Cancel queued or running work in "${group.name}"?`,
                        "Stop",
                        () => {
                          if (appManager.getEndpointEpoch() !== epoch) return;
                          actionHaptic();
                          setBusyMap((prev) => ({ ...prev, [group.id]: "stop" }));
                          void projectsStore
                            .stopGroup(group.id, epoch)
                            .then((ok) => {
                              if (appManager.getEndpointEpoch() !== epoch) return;
                              setNoticeMap((prev) => ({
                                ...prev,
                                [group.id]: ok
                                  ? "Room stopped"
                                  : "Action unavailable on this gateway.",
                              }));
                            })
                            .catch((err) => {
                              if (appManager.getEndpointEpoch() !== epoch) return;
                              notifyError("Could not stop room", err);
                            })
                            .finally(() => {
                              setBusyMap((prev) => {
                                const next = { ...prev };
                                delete next[group.id];
                                return next;
                              });
                            });
                        },
                      );
                    }}
                    style={({ pressed }) => [
                      styles.dangerButton,
                      Boolean(busy) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.dangerButtonText}>
                      {busy === "stop" ? "Stopping..." : "Stop"}
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          </SectionCard>
        );
      })}

      <Sheet
        visible={Boolean(reviewGroup)}
        title={reviewGroup ? `Review · ${reviewGroup.name}` : "Review room approvals"}
        onClose={() => setReviewRoomId(null)}
        closeDisabled={anySheetSubmitInFlight}
      >
        {reviewGroup && (
          <ScrollView contentContainerStyle={styles.sheetContent}>
            <View style={styles.sheetHeaderMeta}>
              <Text style={styles.monoMeta}>
                Room: {reviewGroup.id} • {reviewGroup.pendingApprovals} pending
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Refresh room state"
                disabled={refreshingRoom || anySheetSubmitInFlight}
                onPress={() => {
                  actionHaptic();
                  handleRefreshRoom(reviewGroup.id);
                }}
                style={({ pressed }) => [
                  styles.inlineRetryBtn,
                  (refreshingRoom || anySheetSubmitInFlight) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.inlineRetryText}>
                  {refreshingRoom ? "Refreshing..." : "Refresh"}
                </Text>
              </Pressable>
            </View>

            {sheetOutcome && sheetOutcome.roomId === reviewGroup.id && (
              <View
                style={[
                  styles.testBanner,
                  sheetOutcome.ok ? styles.testBannerOk : styles.testBannerFail,
                ]}
              >
                <Ionicons
                  name={sheetOutcome.ok ? "checkmark-circle-outline" : "alert-circle-outline"}
                  size={17}
                  color={sheetOutcome.ok ? colors.accent : colors.danger}
                />
                <Text
                  style={[
                    styles.testBannerText,
                    { color: sheetOutcome.ok ? colors.accent : colors.danger },
                  ]}
                >
                  {sheetOutcome.message}
                </Text>
              </View>
            )}

            {reviewGroup.pendingActions.length === 0 ? (
              reviewGroup.pendingApprovals > 0 || reviewGroup.pendingDetailsMissing ? (
                <View style={styles.warningBanner}>
                  <Ionicons name="warning-outline" size={18} color={colors.warning} />
                  <Text style={styles.warningBannerText}>
                    Action details are missing from this gateway&apos;s room status. Refresh room
                    state or open the room on Desktop for authoritative review before approving.
                  </Text>
                </View>
              ) : (
                <Text style={styles.description}>
                  No pending approval requests remain in this room.
                </Text>
              )
            ) : (
              reviewGroup.pendingActions.map((item) => {
                const flightKey = approvalFlightKey(reviewGroup.id, item.actionId);
                const isSubmitting = inFlightApprovalKeys.includes(flightKey);
                const approvable = canApproveRoomAction(item);
                const preview = formatRoomActionPreview(item);

                const submitDecision = (choice: "once" | "deny") => {
                  if (item.executionGeneration === null) return;
                  actionHaptic();
                  const epoch = appManager.getEndpointEpoch();
                  void projectsStore
                    .submitGroupApproval(
                      {
                        roomId: reviewGroup.id,
                        actionId: item.actionId,
                        memberId: item.memberId,
                        taskId: item.taskId,
                        executionGeneration: item.executionGeneration,
                        choice,
                      },
                      epoch,
                    )
                    .then((outcome) => {
                      if (appManager.getEndpointEpoch() !== epoch) return;
                      const ok = outcome.approved || outcome.status === "denied";
                      setSheetOutcome({
                        roomId: reviewGroup.id,
                        message: outcome.message,
                        ok,
                      });
                      setNoticeMap((prev) => ({
                        ...prev,
                        [reviewGroup.id]: outcome.message,
                      }));
                    })
                    .catch((err) => {
                      if (appManager.getEndpointEpoch() !== epoch) return;
                      const msg =
                        err instanceof Error && err.message
                          ? err.message
                          : "Could not submit room approval decision.";
                      setSheetOutcome({
                        roomId: reviewGroup.id,
                        message: msg,
                        ok: false,
                      });
                    });
                };

                return (
                  <Card key={item.actionId} style={styles.reviewItemCard}>
                    <View style={styles.metaList}>
                      <Text style={styles.monoMeta}>Member: {formatRoomMemberDisplay(item)}</Text>
                      <Text style={styles.description}>
                        Task: {item.taskId || "(missing)"} • Action:{" "}
                        {item.requestId ?? item.actionId}
                      </Text>
                      <Text style={styles.description}>
                        Scope: {item.scope ?? "Not specified"} • Generation:{" "}
                        {item.executionGeneration !== null
                          ? String(item.executionGeneration)
                          : "(missing)"}
                      </Text>
                      {preview && <Text style={styles.previewText}>{preview}</Text>}
                      {approvable && <CommandRiskFor command={preview} />}
                      {item.description && item.description !== preview && (
                        <Text style={styles.description}>{item.description}</Text>
                      )}
                    </View>

                    {!approvable ? (
                      <View style={styles.warningBanner}>
                        <Ionicons name="warning-outline" size={18} color={colors.warning} />
                        <Text style={styles.warningBannerText}>
                          Action details are missing. Blind approval is disabled — refresh room
                          state or review this request on Desktop.
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.actionRow}>
                        <View style={styles.actionItem}>
                          <Button
                            label={isSubmitting ? "Submitting..." : "Allow once"}
                            disabled={isSubmitting}
                            onPress={() => submitDecision("once")}
                          />
                        </View>
                        <View style={styles.actionItem}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Deny ${formatRoomMemberDisplay(item)}`}
                            accessibilityState={{ disabled: isSubmitting }}
                            disabled={isSubmitting}
                            onPress={() => submitDecision("deny")}
                            style={({ pressed }) => [
                              styles.dangerButton,
                              isSubmitting && styles.disabled,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={styles.dangerButtonText}>Deny</Text>
                          </Pressable>
                        </View>
                      </View>
                    )}
                  </Card>
                );
              })
            )}
          </ScrollView>
        )}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: spacing.page,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 16,
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  title: { color: colors.text, fontSize: 30, fontWeight: "800", letterSpacing: -0.6, flex: 1 },
  back: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.lavenderSurface,
    borderRadius: 15,
  },
  refreshBtn: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accentSurface,
    borderRadius: 15,
  },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tab: {
    flex: 1,
    minHeight: 62,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 3,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
  },
  wrappedTab: { flexBasis: "30%" },
  tabLabel: { color: colors.text, fontSize: 12, fontWeight: "700", textAlign: "center" },
  content: {
    paddingHorizontal: spacing.page,
    paddingTop: 20,
    paddingBottom: 28,
    gap: 14,
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
  },
  card: {
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 16,
  },
  cardHeading: { flexDirection: "row", alignItems: "center", gap: 11 },
  cardTitle: { flex: 1, color: colors.text, fontSize: 17, fontWeight: "700" },
  iconTile: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 13,
  },
  description: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  monoMeta: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 19,
  },
  previewText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    backgroundColor: colors.raised,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  metaList: { gap: 6 },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  badgeEnabled: { backgroundColor: colors.accentSurface },
  badgeDisabled: { backgroundColor: colors.warningSurface },
  badgeText: { fontSize: 12, fontWeight: "700", textTransform: "capitalize" },
  actionRow: { flexDirection: "row", gap: 10 },
  actionItem: { flex: 1 },
  dangerButton: {
    backgroundColor: colors.peachSurface,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
  },
  dangerButtonText: { color: colors.danger, fontSize: 14, fontWeight: "700" },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.peachSurface,
    borderColor: colors.danger,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorBannerText: { flex: 1, color: colors.danger, fontSize: 13, fontWeight: "600" },
  errorText: { color: colors.danger, fontSize: 13, lineHeight: 18 },
  warningText: { color: colors.warning, fontSize: 13, fontWeight: "600" },
  noticeText: { color: colors.accent, fontSize: 13, fontWeight: "600" },
  totalSpendable: { color: colors.text, fontSize: 22, fontWeight: "800", letterSpacing: -0.3 },
  barTrack: {
    height: 12,
    borderRadius: 8,
    backgroundColor: colors.raised,
    overflow: "hidden",
  },
  barFill: {
    height: "100%",
    borderRadius: 8,
  },
  usageStatsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
  },
  usageStat: { flex: 1, gap: 2 },
  usageStatLabel: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  usageStatValue: { color: colors.text, fontSize: 15, fontWeight: "700" },
  mcpHeaderRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  mcpHeaderCopy: { flex: 1, gap: 4 },
  healthPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.raised,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  healthDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  testBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  testBannerOk: { backgroundColor: colors.accentSurface },
  testBannerFail: { backgroundColor: colors.peachSurface },
  testBannerText: { flex: 1, fontSize: 13, fontWeight: "600" },
  warningBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.warningSurface,
    borderColor: colors.warning,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  warningBannerText: { flex: 1, color: colors.warning, fontSize: 13, fontWeight: "600" },
  inlineErrorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
  },
  inlineErrorText: { flex: 1, color: colors.danger, fontSize: 13, fontWeight: "600" },
  inlineRetryBtn: {
    backgroundColor: colors.raised,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineRetryText: { color: colors.text, fontSize: 12, fontWeight: "700" },
  sheetContent: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
    gap: 12,
  },
  sheetHeaderMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  reviewItemCard: {
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 14,
    gap: 10,
  },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
});
