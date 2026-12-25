import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Alert,
  AppState as NativeAppState,
  FlatList,
  Keyboard,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { appManager, useAppStore, type AppState, type SessionRow } from "../state";
import { useRenderCounter } from "../state/conversationDiagnostics";
import { fleetStore, useFleetStore } from "../state/fleetStore";
import { opsStore, useOpsStore } from "../state/opsStore";
import { projectsStore, useProjectsStore } from "../state/projectsStore";
import { colors } from "../theme";
import { ConnectionActions } from "../components/ConnectionActions";
import { SettingsScreen } from "./SettingsScreen";
import { OpsScreen } from "./OpsScreen";
import { Button, Card, ui } from "../components/UI";
import { useBack } from "../components/useBack";
import { MissionStrip } from "../components/MissionStrip";
import { PlaceVisitNotices } from "../components/PlaceVisitNotices";
import { readAgentRequest } from "../components/agentRequest";
import { AttentionInboxSheet, type AttentionItem } from "../components/AttentionInboxSheet";
import { BriefingSheet } from "../components/BriefingSheet";
import { Sheet } from "../components/Sheet";
import { VoiceEntryTransaction } from "../components/voiceEntryTransaction";
import { actionHaptic } from "../components/haptics";
import { ModelPicker, type LoadState } from "../components/ModelPicker";
import {
  mobileModelChoices,
  recentWorkspaces,
  filterWorkspaces,
  workspaceName,
  type ModelChoice,
} from "../components/selections";
import {
  chatAttentionKey,
  chatDraftKey,
  chatDraftAliases,
  draftsWithOpenEdits,
  emptyListText,
  projectLocalWork,
  filterSessions,
  sessionFlags,
  type SessionFilter,
} from "../components/sessionFilters";
import { useConnectionGrace } from "../components/useConnectionGrace";
import {
  missionControlNative,
  type MissionControlSnapshotPayload,
} from "../components/missionControlNative";
import { formatMonitorPulse } from "../components/monitorPulse";
import { buildSinceYouLeft } from "../components/sinceYouLeft";
import {
  clearSinceYouLeftHistory,
  markSinceYouLeftReviewed,
  useSinceYouLeftLastReviewedAt,
  useWidgetShowTitles,
} from "../preferences";
import { subscribeDeepLinkAction } from "../notifications";
import Ionicons from "@expo/vector-icons/Ionicons";
import { age, chatRowLabel, counted } from "../components/chatRow";
import { connectionMessage, showHomeError } from "../components/status";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { UndoBar, type UndoOffer } from "../components/UndoBar";

let missionSnapshotEpochSeq = 0;
function nextMissionSnapshotEpoch(): number {
  missionSnapshotEpochSeq += 1;
  return missionSnapshotEpochSeq;
}

function normalizeProjectCwd(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  const slashed = trimmed.replace(/\\/g, "/");
  const stripped = slashed.replace(/\/+$/, "");
  return stripped.length > 0 ? stripped : "/";
}

function matchesProjectCwd(sessionCwd: unknown, projectCwd: unknown): boolean {
  const normSession = normalizeProjectCwd(sessionCwd);
  const normProject = normalizeProjectCwd(projectCwd);
  if (!normSession || !normProject) return false;
  return (
    normSession === normProject ||
    normSession.startsWith(normProject === "/" ? "/" : `${normProject}/`)
  );
}
export function HomeScreen({ onSetup }: { onSetup: () => void }) {
  const [settings, setSettings] = useState<false | "chats" | "places">(false);
  const [ops, setOps] = useState(false);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const homeVisible = useAppStore((s) => s.activeSessionId === null);
  useEffect(() => {
    if (!homeVisible) {
      setSettings(false);
      setOps(false);
      setAttentionOpen(false);
      Keyboard.dismiss();
    }
  }, [homeVisible]);
  useEffect(
    () =>
      subscribeDeepLinkAction((action) => {
        if (action === "inbox") {
          setOps(false);
          setSettings(false);
          setAttentionOpen(true);
        } else if (action === "ops") {
          setSettings(false);
          setAttentionOpen(false);
          setOps(true);
        }
      }),
    [],
  );
  const overlayOpen = !!settings || ops;
  const leaveSettings = useMemo(
    () => ({ label: "Back to chats", onPress: () => setSettings(false) }),
    [],
  );
  const leaveOps = useMemo(() => ({ label: "Back to chats", onPress: () => setOps(false) }), []);
  return (
    <>
      <View
        importantForAccessibility={overlayOpen || !homeVisible ? "no-hide-descendants" : "auto"}
        aria-hidden={overlayOpen || !homeVisible}
        style={{ flex: 1, display: overlayOpen ? "none" : "flex" }}
      >
        <HomeContent
          visible={homeVisible && !overlayOpen}
          attentionOpen={attentionOpen}
          setAttentionOpen={setAttentionOpen}
          onSettings={() => setSettings("chats")}
          onPlaceVisits={() => setSettings("places")}
          onSetup={onSetup}
          onOps={() => setOps(true)}
        />
      </View>
      {settings && homeVisible && (
        <ErrorBoundary name="Settings" leave={leaveSettings}>
          <SettingsScreen
            initialTab={settings}
            onBack={leaveSettings.onPress}
            onSetup={() => {
              setSettings(false);
              onSetup();
            }}
          />
        </ErrorBoundary>
      )}
      {ops && homeVisible && (
        <ErrorBoundary name="Ops" leave={leaveOps}>
          <OpsScreen onBack={leaveOps.onPress} />
        </ErrorBoundary>
      )}
    </>
  );
}

/** Home stays mounted under an open chat, so it leaves out what is typed there until it shows again. */
function useHomeDrafts() {
  const current = useAppStore((s) =>
    s.activeSessionId === null ? { drafts: s.drafts, edits: s.queuedDrafts } : null,
  );
  const shown = useRef<{ drafts: AppState["drafts"]; edits: AppState["queuedDrafts"] }>(
    current ?? { drafts: {}, edits: {} },
  );
  if (current) shown.current = current;
  const { drafts, edits } = shown.current;
  return useMemo(() => draftsWithOpenEdits(drafts, edits), [drafts, edits]);
}

const saveReviewed = (save: () => void) => {
  try {
    save();
  } catch (error) {
    Alert.alert("Could not save", error instanceof Error ? error.message : String(error));
  }
};
/** Below the chats that are loaded: the next page, or what a search finds among all older chats. */
function OlderChats({
  query,
  shown,
  epoch,
  status,
  onLoad,
}: {
  query: string;
  shown: readonly { id: string }[];
  epoch: number;
  status: "idle" | "loading" | "failed";
  onLoad: () => void;
}) {
  const [found, setFound] = useState<{ query: string; rows: SessionRow[] | null } | null>(null);
  useEffect(() => {
    if (query.length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      void appManager
        .searchSessions(query)
        .catch(() => null)
        .then((rows) => {
          if (current) setFound({ query, rows });
        });
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, epoch]);
  if (query.length < 2)
    return status === "loading" ? (
      <Text accessibilityLiveRegion="polite" style={[ui.muted, { textAlign: "center" }]}>
        Loading older chats…
      </Text>
    ) : (
      // Scrolling loads them too, but not after a filter, or when the end was reached while offline.
      <Button
        label={status === "failed" ? "Could not load older chats. Try again" : "Load older chats"}
        secondary
        onPress={onLoad}
      />
    );
  const known = new Set(shown.map((row) => row.id));
  const rows = found?.query === query ? found.rows?.filter((row) => !known.has(row.id)) : undefined;
  return (
    <View style={{ gap: 4 }}>
      <Text accessibilityLiveRegion="polite" style={ui.muted}>
        {found?.query !== query
          ? "Searching older chats…"
          : !rows
            ? "Could not search older chats."
            : rows.length
              ? "Also found in Hermes"
              : "No older chats match."}
      </Text>
      {rows?.map((row) => (
        <Pressable
          key={row.id}
          accessibilityRole="button"
          accessibilityLabel={`Open ${row.title || "Untitled session"}`}
          onPress={() => void appManager.openKnownSession(row.id, epoch).catch(() => {})}
          style={{ minHeight: 48, justifyContent: "center" }}
        >
          <Text numberOfLines={2} style={{ color: colors.accent, fontSize: 16 }}>
            {row.title || "Untitled session"}
            {row.pinned ? " · Pinned" : ""}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function HomeContent({
  visible,
  attentionOpen,
  setAttentionOpen,
  onSettings,
  onPlaceVisits,
  onSetup,
  onOps,
}: {
  visible: boolean;
  attentionOpen: boolean;
  setAttentionOpen: (open: boolean) => void;
  onSettings: () => void;
  onPlaceVisits: () => void;
  onSetup: () => void;
  onOps: () => void;
}) {
  useRenderCounter("home");
  const state = useAppStore((s) => ({
    credentialsConfigured: s.credentialsConfigured,
    sessions: s.sessions,
    sessionList: s.sessionList,
    pendingSessionTitles: s.pendingSessionTitles,
    outbox: s.outbox,
    queuedEdits: s.queuedEdits,
    connection: s.connection,
    gatewayUsesTailscale: s.gatewayUsesTailscale,
    vpnActive: s.vpnActive,
    error: s.error,
    historyTruncated: s.historyTruncated,
    sessionCursor: s.sessionCursor,
    chatsWithoutUpdates: s.chatsWithoutUpdates,
  }));
  const drafts = useHomeDrafts();
  const monitorPulse = useAppStore((s) => formatMonitorPulse(s));
  const attentionKey = useAppStore((s) => chatAttentionKey(s.chats));
  const promptKey = useAppStore((s) =>
    JSON.stringify(
      Object.entries(s.chats)
        .filter(([, chat]) => !!chat?.prompts?.length)
        .map(([sid, chat]) => [
          sid,
          chat?.snapshot?.execution_generation ?? null,
          chat!.prompts!.map((p: any) => [
            String(p?.prompt_id ?? p?.id ?? ""),
            typeof p?.execution_generation === "number" ? p.execution_generation : null,
            Array.isArray(p?.questions)
              ? p.questions.map((q: any) => [q?.id ?? "", !!q?.locked])
              : null,
          ]),
        ])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    ),
  );
  const draftImageKey = useAppStore((s) => chatDraftKey(s.chats));
  const aliasKey = useAppStore((s) => chatDraftAliases(s.chats));
  const fleet = useFleetStore();
  const projects = useProjectsStore();
  const ops = useOpsStore();
  const widgetShowTitles = useWidgetShowTitles();
  const configuredOrigin = appManager.getConfiguredOrigin();
  const lastReviewedAt = useSinceYouLeftLastReviewedAt(configuredOrigin);
  const lastMissionSnapshotKey = useRef("");
  const connectionGrace = useConnectionGrace();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<SessionFilter>("all");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [found, setFound] = useState<SessionRow[] | null>(null);
  const lookupGeneration = useRef(0);
  const foundEpoch = useRef<number | null>(null);
  const changeSearch = (value: string) => {
    lookupGeneration.current++;
    foundEpoch.current = null;
    setFound(null);
    setSearch(value);
  };
  useBack(visible && !!search, () => changeSearch(""));
  const [refreshing, setRefreshing] = useState(false);
  /** The gateway can send older chats and search them. */
  const paged = !!state.sessionCursor;
  const [older, setOlder] = useState<"idle" | "loading" | "failed">("idle");
  const [creating, setCreating] = useState(false);
  const [createPanel, setCreatePanel] = useState<"main" | "workspace" | "model">("main");
  const [workspace, setWorkspace] = useState("");
  const [workspaceSearch, setWorkspaceSearch] = useState("");
  const [model, setModel] = useState<ModelChoice | null>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [catalogue, setCatalogue] = useState<unknown>(null);
  const modelOptions = useMemo(() => mobileModelChoices(catalogue, catalogue), [catalogue]);
  const defaults = catalogue as { model?: unknown; provider?: unknown } | null;
  const modelDefault =
    typeof defaults?.model === "string"
      ? `${defaults.model}${typeof defaults.provider === "string" ? ` · ${defaults.provider}` : ""}`
      : "";
  const [modelLoad, setModelLoad] = useState<LoadState>("loading");
  const [modelRetry, setModelRetry] = useState(0);
  const [createBusy, setCreateBusy] = useState(false);
  const createFlight = useRef<object | null>(null);
  const [createUncertain, setCreateUncertain] = useState(false);
  const createScope = useRef<number | null>(null);
  const createModelScope = useRef<string | null>(null);
  const endpointEpoch = appManager.getEndpointEpoch();
  const previousEpochRef = useRef(endpointEpoch);
  const modelScope = appManager.getNewChatModelScope();
  const creatingHere =
    creating && createScope.current === endpointEpoch && createModelScope.current === modelScope;
  const navigationRevision = appManager.getNavigationRevision();
  useEffect(() => {
    const epochChanged = previousEpochRef.current !== endpointEpoch;
    previousEpochRef.current = endpointEpoch;
    lookupGeneration.current++;
    foundEpoch.current = null;
    setFound(null);
    setArchived(null);
    setOlder("idle");
    fleetStore.reset();
    opsStore.reset();
    projectsStore.reset();
    setSelectedProjectId(null);
    setBriefingOpen(false);
    setAttentionOpen(false);
    lastMissionSnapshotKey.current = "";
    if (epochChanged && missionControlNative.available) {
      void missionControlNative
        .clearSnapshot({
          snapshotEpoch: nextMissionSnapshotEpoch(),
          origin: appManager.getConfiguredOrigin(),
        })
        .catch(() => {});
    }
  }, [endpointEpoch, setAttentionOpen]);
  useEffect(() => {
    if (!visible) {
      setAttentionOpen(false);
      setBriefingOpen(false);
    }
  }, [visible, setAttentionOpen]);
  useEffect(() => {
    if (!visible || state.connection !== "ready") return;
    void fleetStore.refresh(endpointEpoch);
    void projectsStore.refresh(endpointEpoch);
  }, [visible, state.connection, endpointEpoch]);
  const attentionItems = useMemo<AttentionItem[]>(() => {
    const titleBySession = new Map<string, string>();
    for (const s of state.sessions) {
      if (s.title) titleBySession.set(s.id, s.title);
    }
    const titleFor = (sid: string) =>
      state.pendingSessionTitles[sid] ?? titleBySession.get(sid) ?? "Session";
    const merged = new Map<string, AttentionItem>();
    const origin = configuredOrigin || undefined;
    const chats = appManager.getState().chats;
    for (const [sid, chat] of Object.entries(chats)) {
      if (!chat?.prompts?.length) continue;
      const snapshotGen =
        typeof chat.snapshot?.execution_generation === "number" &&
        Number.isSafeInteger(chat.snapshot.execution_generation) &&
        chat.snapshot.execution_generation >= 0
          ? chat.snapshot.execution_generation
          : undefined;
      for (const raw of chat.prompts) {
        if (!raw || typeof raw !== "object") continue;
        const p = raw as Record<string, unknown>;
        const promptId = String(p.prompt_id ?? p.id ?? "").trim();
        if (!promptId) continue;
        const key = `${sid}:${promptId}`;
        const promptGen =
          typeof p.execution_generation === "number" &&
          Number.isSafeInteger(p.execution_generation) &&
          p.execution_generation >= 0
            ? p.execution_generation
            : snapshotGen;
        const verified = promptGen !== undefined && chat.snapshot !== null;
        merged.set(key, {
          sessionId: sid,
          sessionTitle: titleFor(sid),
          promptId,
          ...readAgentRequest(p),
          ...(promptGen !== undefined ? { executionGeneration: promptGen } : {}),
          origin,
          source: "canonical",
          verified,
          stale: false,
        });
      }
    }
    for (const entry of fleet.pendingApprovals) {
      const key = `${entry.session_id}:${entry.prompt_id}`;
      const existing = merged.get(key);
      if (existing) {
        // Preserve cached local canonical prompt fields & execution_generation; only fill missing metadata
        merged.set(key, {
          ...existing,
          command: existing.command ?? entry.command,
          description: existing.description ?? entry.description,
          question: existing.question ?? entry.question,
          choices: existing.choices ?? entry.choices,
          multiSelect: existing.multiSelect ?? entry.multi_select,
          questions: existing.questions ?? entry.questions,
          executionGeneration: existing.executionGeneration ?? entry.execution_generation,
          origin: existing.origin ?? entry.origin ?? origin,
          lastCheckedAt: entry.lastCheckedAt ?? null,
        });
      } else {
        merged.set(key, {
          sessionId: entry.session_id,
          sessionTitle: titleFor(entry.session_id),
          promptId: entry.prompt_id,
          kind: entry.kind,
          command: entry.command,
          description: entry.description,
          question: entry.question,
          choices: entry.choices,
          multiSelect: entry.multi_select,
          questions: entry.questions,
          executionGeneration: entry.execution_generation,
          origin: entry.origin ?? origin,
          source: entry.source ?? "legacy",
          verified: entry.verified ?? false,
          stale: entry.stale ?? false,
          lastCheckedAt: entry.lastCheckedAt ?? null,
        });
      }
    }
    return [...merged.values()];
  }, [
    fleet.pendingApprovals,
    attentionKey,
    promptKey,
    state.sessions,
    state.pendingSessionTitles,
    configuredOrigin,
  ]);
  const sinceYouLeftModel = useMemo(
    () =>
      buildSinceYouLeft({
        origin: configuredOrigin,
        lastReviewedAt,
        connected: state.connection === "ready",
        connectionState: state.connection,
        historyTruncated: state.historyTruncated,
        sessions: state.sessions,
        chats: appManager.getState().chats,
        attentionItems,
        outbox: state.outbox,
        queuedEdits: state.queuedEdits,
        fleet,
        pendingSessionTitles: state.pendingSessionTitles,
      }),
    [
      configuredOrigin,
      lastReviewedAt,
      state.connection,
      state.historyTruncated,
      state.sessions,
      state.outbox,
      state.queuedEdits,
      state.pendingSessionTitles,
      attentionItems,
      attentionKey,
      promptKey,
      fleet,
    ],
  );
  useEffect(() => {
    if (!missionControlNative.available) return;
    if (!state.credentialsConfigured) {
      if (lastMissionSnapshotKey.current !== "cleared") {
        lastMissionSnapshotKey.current = "cleared";
        void missionControlNative
          .clearSnapshot({
            snapshotEpoch: nextMissionSnapshotEpoch(),
            origin: appManager.getConfiguredOrigin(),
          })
          .catch(() => {});
      }
      return;
    }
    const attentionCount = Math.max(monitorPulse.urgentCount, attentionItems.length);
    const widgetPulse = formatMonitorPulse(
      {
        connection: state.connection,
        sessions: state.sessions,
        chats: appManager.getState().chats,
      },
      { showTitles: widgetShowTitles, attentionCount },
    );
    const snapshotBody = {
      runningCount: widgetPulse.runningCount,
      attentionCount,
      subagentCount: fleet.activeSubagents,
      processCount: fleet.activeProcesses,
      delegationPaused: fleet.delegationPaused,
      connection:
        state.connection === "ready"
          ? "online"
          : state.connection === "connecting" || state.connection === "reconnecting"
            ? "reconnecting"
            : "offline",
      headline: widgetShowTitles
        ? widgetPulse.urgentCount > 0 || widgetPulse.runningCount > 0
          ? widgetPulse.body
          : ""
        : widgetPulse.body,
      showTitles: widgetShowTitles,
      origin: configuredOrigin,
    };
    const key = JSON.stringify([endpointEpoch, snapshotBody]);
    if (key === lastMissionSnapshotKey.current) return;
    lastMissionSnapshotKey.current = key;
    const payload: MissionControlSnapshotPayload = {
      ...snapshotBody,
      updatedAtMs: Date.now(),
      snapshotEpoch: nextMissionSnapshotEpoch(),
    };
    void missionControlNative.updateSnapshot(payload).catch(() => {});
  }, [
    endpointEpoch,
    configuredOrigin,
    widgetShowTitles,
    state.credentialsConfigured,
    state.connection,
    state.sessions,
    monitorPulse.runningCount,
    monitorPulse.urgentCount,
    monitorPulse.body,
    attentionItems.length,
    fleet.activeSubagents,
    fleet.activeProcesses,
    fleet.delegationPaused,
  ]);
  const handleTogglePause = useCallback(() => {
    const nextPaused = !fleet.delegationPaused;
    const epoch = endpointEpoch;
    Alert.alert(
      nextPaused ? "Pause subagent spawning?" : "Resume subagent spawning?",
      nextPaused
        ? "Running tasks will finish, but new subagents will wait until you resume."
        : "Hermes will be allowed to spawn new subagents again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: nextPaused ? "Pause" : "Resume",
          style: nextPaused ? "destructive" : "default",
          onPress: () => {
            actionHaptic();
            void fleetStore.toggleDelegationPause(nextPaused, epoch).catch((e) => {
              if (appManager.getEndpointEpoch() === epoch) {
                Alert.alert(
                  "Could not update spawning",
                  e instanceof Error ? e.message : String(e),
                );
              }
            });
          },
        },
      ],
    );
  }, [fleet.delegationPaused, endpointEpoch]);
  const handleApprovalViewed = useCallback(
    (sid: string, promptId: string) => {
      fleetStore.markApprovalReceived(sid, promptId, endpointEpoch);
    },
    [endpointEpoch],
  );
  const workspaces = useMemo(() => recentWorkspaces(state.sessions), [state.sessions]);
  useEffect(() => {
    if (!creatingHere || createPanel !== "model") return;
    let live = true;
    const refresh = () => {
      const cached = appManager.getNewChatModelCatalogue();
      setCatalogue(cached);
      setModelLoad(cached ? "ready" : "loading");
      void appManager
        .loadNewChatModelCatalogue()
        .then((result) => {
          if (!live || appManager.getNewChatModelScope() !== modelScope) return;
          setCatalogue(result);
          setModelLoad("ready");
        })
        .catch(() => {
          if (
            live &&
            !appManager.getNewChatModelCatalogue() &&
            appManager.getNewChatModelScope() === modelScope
          )
            setModelLoad("error");
        });
    };
    refresh();
    const foreground = NativeAppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      live = false;
      foreground.remove();
    };
  }, [creatingHere, createPanel, modelScope, modelRetry, state.connection === "ready"]);
  function openCreate() {
    if (createFlight.current) return;
    const cached = appManager.getNewChatModelCatalogue();
    setCatalogue(cached);
    setModelLoad(cached ? "ready" : "loading");
    createScope.current = appManager.getEndpointEpoch();
    createModelScope.current = appManager.getNewChatModelScope();
    setCreatePanel("main");
    setWorkspace("");
    setWorkspaceSearch("");
    setModel(null);
    setModelSearch("");
    setCreateUncertain(false);
    setCreating(true);
  }
  function startCreate(voice: boolean) {
    if (
      createFlight.current ||
      createUncertain ||
      createScope.current !== appManager.getEndpointEpoch() ||
      createModelScope.current !== appManager.getNewChatModelScope() ||
      appManager.getNavigationRevision() !== navigationRevision ||
      appManager.getState().activeSessionId !== null
    )
      return;
    actionHaptic();
    const options = {
      ...(workspace ? { cwd: workspace } : {}),
      ...(model
        ? { model: model.model, ...(model.provider ? { provider: model.provider } : {}) }
        : {}),
    };
    if (!voice) {
      try {
        appManager.beginCreateSession(options);
        setCreating(false);
      } catch (error) {
        Alert.alert(
          "Could not start chat",
          error instanceof Error ? error.message : "Gateway is not ready.",
        );
      }
      return;
    }
    const flight = {};
    createFlight.current = flight;
    setCreateBusy(true);
    const epoch = createScope.current!,
      origin = appManager.getConfiguredOrigin();
    let knownId: string | null = null;
    const transaction = new VoiceEntryTransaction(epoch, origin, () => ({
      epoch: appManager.getEndpointEpoch(),
      origin: appManager.getConfiguredOrigin(),
      revision: appManager.getNavigationRevision(),
      session: appManager.getState().activeSessionId,
    }));
    const valid = () => transaction.owns() && appManager.getState().activeSessionId === null;
    void appManager
      .createSession(options, {
        valid,
        onCreated: (id) => {
          knownId = id;
        },
        onActivated: transaction.activated,
      })
      .then((id) => {
        if (voice) transaction.publish(id);
        else transaction.cancel();
        if (transaction.owns()) setCreating(false);
      })
      .catch(() => {
        transaction.cancel();
        if (!transaction.owns()) return;
        if (knownId) {
          const target = knownId;
          Alert.alert("Chat created", "The chat was created but could not be opened.", [
            { text: "Later", style: "cancel" },
            {
              text: voice ? "Open voice" : "Open chat",
              onPress: () => {
                if (
                  !transaction.owns() ||
                  ![null, target].includes(appManager.getState().activeSessionId)
                )
                  return;
                const retry = new VoiceEntryTransaction(epoch, origin, () => ({
                  epoch: appManager.getEndpointEpoch(),
                  origin: appManager.getConfiguredOrigin(),
                  revision: appManager.getNavigationRevision(),
                  session: appManager.getState().activeSessionId,
                }));
                void appManager
                  .openSession(target, { valid: retry.owns, onActivated: retry.activated })
                  .then((resolved) => {
                    if (voice) retry.publish(resolved ?? target);
                    else retry.cancel();
                  })
                  .catch(() => {
                    const owns = retry.owns();
                    retry.cancel();
                    if (owns)
                      Alert.alert("Could not open chat", "Find the created chat in the chat list.");
                  });
              },
            },
          ]);
          void appManager.refreshSessions().catch(() => {});
        } else {
          setCreateUncertain(true);
          Alert.alert(
            "Creation status unknown",
            "Review the refreshed chat list before starting another conversation. A chat may already have been created.",
          );
          void appManager.refreshSessions().catch(() => {});
        }
      })
      .finally(() => {
        if (createFlight.current === flight) {
          createFlight.current = null;
          setCreateBusy(false);
        }
      });
  }
  function closeCreate() {
    if (!createFlight.current) {
      createScope.current = null;
      setCreateUncertain(false);
      setCreating(false);
    }
  }
  useEffect(() => {
    if (creating && !creatingHere) {
      createScope.current = null;
      setCreating(false);
    }
  }, [creating, creatingHere]);

  const [archived, setArchived] = useState<UndoOffer | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const selectionGeneration = useRef(0);
  selectedRef.current = selected;
  const [rename, setRename] = useState("");
  const renameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [renaming, setRenaming] = useState(false);
  const renameBusy = selected !== null && state.pendingSessionTitles[selected] !== undefined;
  const [renameError, setRenameError] = useState("");
  const cancelRename = () => {
    setRenaming(false);
    setRenameError("");
  };
  const projectedSessions = useMemo(
    () =>
      projectLocalWork(
        state.sessions,
        drafts,
        attentionKey,
        state.outbox,
        state.queuedEdits,
        draftImageKey,
        aliasKey,
      ),
    [
      state.sessions,
      drafts,
      attentionKey,
      state.outbox,
      state.queuedEdits,
      draftImageKey,
      aliasKey,
    ],
  );
  const inventory = useMemo(
    () =>
      sessionFlags(
        projectedSessions,
        drafts,
        attentionKey,
        state.outbox,
        state.queuedEdits,
        state.connection === "ready",
        draftImageKey,
      ),
    [
      projectedSessions,
      drafts,
      attentionKey,
      state.outbox,
      state.queuedEdits,
      state.connection,
      draftImageKey,
    ],
  );
  const rows = useMemo(() => {
    const base = filterSessions(
      projectedSessions.map((row) => {
        const title = state.pendingSessionTitles[row.id];
        return title === undefined ? row : { ...row, title };
      }),
      inventory.flags,
      filter,
      search,
    );
    if (!selectedProjectId) return base;
    const project = projects.projects.find((p) => p.id === selectedProjectId);
    if (!project) return base;
    return base.filter(
      (row) => project.sessionIds.includes(row.id) || matchesProjectCwd(row.cwd, project.cwd),
    );
  }, [
    projectedSessions,
    state.pendingSessionTitles,
    inventory.flags,
    filter,
    search,
    selectedProjectId,
    projects.projects,
  ]);
  const narrowed = !!search.trim() || filter !== "all" || !!selectedProjectId;
  function loadOlder() {
    if (!paged || state.connection !== "ready") return;
    const epoch = endpointEpoch;
    setOlder("loading");
    void appManager.loadMoreSessions().then(
      () => setOlder("idle"),
      () => setOlder(appManager.getEndpointEpoch() === epoch ? "failed" : "idle"),
    );
  }
  const selectedRow = state.sessions.find((s) => s.id === selected);
  const workingCount = state.sessions.filter(
    (s) => inventory.flags[s.id]?.running && !inventory.flags[s.id]?.attention,
  ).length;
  const attentionCount = inventory.counts.attention;
  async function action(
    operation: string,
    payload: Record<string, unknown>,
    options?: { discardDraft?: boolean },
  ) {
    if (!selected) return;
    const target = selected,
      epoch = endpointEpoch;
    if (appManager.getEndpointEpoch() !== epoch || selectedRef.current !== target) return;
    try {
      await appManager.mutate(target, operation, payload, options);
      if (appManager.getEndpointEpoch() === epoch && selectedRef.current === target)
        setSelected(null);
    } catch (e) {
      if (appManager.getEndpointEpoch() !== epoch || selectedRef.current !== target) return;
      Alert.alert("Could not update session", e instanceof Error ? e.message : "Please try again.");
    }
  }
  async function archive() {
    if (!selected) return;
    const target = selected,
      epoch = endpointEpoch,
      title = selectedRow?.title || "Untitled session";
    setSelected(null);
    try {
      const undo = await appManager.archiveSession(target);
      if (appManager.getEndpointEpoch() === epoch)
        setArchived({ text: `Archived “${title}”`, undo });
    } catch (e) {
      if (appManager.getEndpointEpoch() === epoch)
        Alert.alert(
          "Could not archive session",
          e instanceof Error ? e.message : "Please try again.",
        );
    }
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingHorizontal: 20 }}>
      <View style={{ paddingTop: 18, paddingBottom: 16, gap: 14 }}>
        <View style={[ui.row, { gap: 12 }]}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 15,
              backgroundColor: colors.peach,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name="sparkles" size={23} color={colors.ink} />
          </View>
          <View style={{ flex: 1 }}>
            <Text accessibilityRole="header" style={[ui.heading, { fontSize: 31 }]}>
              Hermes
            </Text>
            {(workingCount > 0 || attentionCount > 0) && (
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                {workingCount > 0 ? `${workingCount} working` : ""}
                {workingCount > 0 && attentionCount > 0 ? "  ·  " : ""}
                {attentionCount > 0 ? `${attentionCount} needs you` : ""}
              </Text>
            )}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            onPress={() => {
              Keyboard.dismiss();
              actionHaptic();
              onSettings();
            }}
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              backgroundColor: colors.lavenderSurface,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name="settings-outline" size={22} color={colors.lavender} />
          </Pressable>
        </View>
        {state.connection !== "ready" && !connectionGrace && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: colors.warning, fontSize: 13, flex: 1 }}
            >
              {connectionMessage(state.connection, state.gatewayUsesTailscale, state.vpnActive)}
            </Text>
            <ConnectionActions connection={state.connection} onSetup={onSetup} />
          </View>
        )}
        {state.historyTruncated && !paged && (
          <Text style={ui.muted}>
            Older chats are not in this list. Search covers only the chats shown.
          </Text>
        )}
        {showHomeError(state.error, state.connection, connectionGrace) ? (
          <Text style={{ color: colors.warning }}>{state.error}</Text>
        ) : null}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: colors.surface,
            borderRadius: 18,
            paddingLeft: 15,
            minHeight: 50,
          }}
        >
          <Ionicons name="search-outline" size={20} color={colors.muted} />
          <TextInput
            value={search}
            onChangeText={changeSearch}
            placeholder="Find a chat"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Search sessions"
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 50,
              paddingHorizontal: 12,
              color: colors.text,
              fontSize: 16,
            }}
          />
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {(
            [
              ["all", "All"],
              ["running", "Running"],
              ["attention", "Needs you"],
              ["unread", "Unread"],
              ["drafts", "Drafts"],
            ] as const
          ).map(([value, label]) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ checked: filter === value }}
              accessibilityLabel={
                value === "running" && state.connection !== "ready"
                  ? "Running, connect to check"
                  : `${label}, ${counted(inventory.counts[value], "session")}`
              }
              onPress={() => {
                actionHaptic();
                lookupGeneration.current++;
                foundEpoch.current = null;
                setFound(null);
                setFilter(value);
              }}
              style={{
                minHeight: 48,
                paddingHorizontal: 15,
                borderRadius: 24,
                justifyContent: "center",
                backgroundColor: filter === value ? colors.accent : colors.surface,
              }}
            >
              <Text
                style={{
                  color: filter === value ? colors.ink : colors.text,
                  fontWeight: filter === value ? "700" : "500",
                }}
              >
                {label}{" "}
                {value === "running" && state.connection !== "ready"
                  ? "—"
                  : inventory.counts[value]}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        {state.historyTruncated && !paged && (
          <Button
            label="Look up exact title"
            secondary
            disabled={!search.trim() || state.connection !== "ready"}
            onPress={() => {
              const query = search.trim(),
                epoch = endpointEpoch,
                generation = ++lookupGeneration.current;
              void appManager
                .findByTitle(query)
                .then((results) => {
                  if (
                    generation === lookupGeneration.current &&
                    epoch === appManager.getEndpointEpoch()
                  ) {
                    foundEpoch.current = epoch;
                    setFound(results);
                  }
                })
                .catch((e) => {
                  if (
                    generation === lookupGeneration.current &&
                    epoch === appManager.getEndpointEpoch()
                  )
                    Alert.alert("Lookup failed", String(e));
                });
            }}
          />
        )}
        {found && (
          <Card>
            <Text style={ui.text}>
              {found.length
                ? filter === "all"
                  ? "Exact title results"
                  : "Exact title results · all sessions"
                : "No session found with that exact title."}
            </Text>
            {found.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                style={{ minHeight: 48, justifyContent: "center" }}
                onPress={() => {
                  if (foundEpoch.current !== appManager.getEndpointEpoch()) return;
                  const foundAtEpoch = foundEpoch.current;
                  lookupGeneration.current++;
                  foundEpoch.current = null;
                  setFound(null);
                  void appManager.openKnownSession(item.id, foundAtEpoch).catch(() => {});
                }}
              >
                <Text style={{ color: colors.accent, paddingVertical: 6 }}>
                  {state.pendingSessionTitles[item.id] ?? (item.title || item.id)}
                  {(state.sessions.find((row) => row.id === item.id)?.pinned ?? item.pinned)
                    ? " · Pinned"
                    : ""}
                </Text>
              </Pressable>
            ))}
            <Button
              label="Close results"
              secondary
              onPress={() => {
                lookupGeneration.current++;
                foundEpoch.current = null;
                setFound(null);
              }}
            />
          </Card>
        )}
      </View>
      <FlatList
        data={rows}
        extraData={fleet.roster}
        keyExtractor={(s) => s.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.accent}
            onRefresh={() => {
              setRefreshing(true);
              const epoch = endpointEpoch;
              void Promise.all([
                appManager.reloadSessions(),
                state.connection === "ready" ? fleetStore.refresh(epoch) : Promise.resolve(),
                state.connection === "ready" ? projectsStore.refresh(epoch) : Promise.resolve(),
              ])
                .catch((e) => Alert.alert("Refresh failed", String(e)))
                .finally(() => setRefreshing(false));
            }}
          />
        }
        contentContainerStyle={{ paddingBottom: 105, gap: 10 }}
        onEndReachedThreshold={1}
        onEndReached={() => {
          if (!narrowed && older === "idle") loadOlder();
        }}
        ListFooterComponent={
          paged && state.connection === "ready" ? (
            <OlderChats
              query={search.trim()}
              shown={rows}
              epoch={endpointEpoch}
              status={older}
              onLoad={loadOlder}
            />
          ) : undefined
        }
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <PlaceVisitNotices visible={visible} onOpen={onPlaceVisits} />
            <MissionStrip
              runningCount={inventory.counts.running}
              subagentCount={fleet.activeSubagents}
              processCount={fleet.activeProcesses}
              attentionCount={attentionItems.length}
              delegationPaused={fleet.delegationPaused}
              refreshing={fleet.refreshing}
              connected={state.connection === "ready"}
              onOpenAttention={() => {
                actionHaptic();
                setAttentionOpen(true);
              }}
              onTogglePause={handleTogglePause}
              onRefresh={() => {
                actionHaptic();
                void fleetStore.refresh(endpointEpoch);
              }}
              onOpenOps={() => {
                Keyboard.dismiss();
                actionHaptic();
                onOps();
              }}
              onOpenBriefing={() => {
                actionHaptic();
                setBriefingOpen(true);
                if (state.connection === "ready") void opsStore.refresh(endpointEpoch);
              }}
            />
            {projects.projects.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selectedProjectId === null }}
                  accessibilityLabel="All projects"
                  onPress={() => {
                    actionHaptic();
                    setSelectedProjectId(null);
                  }}
                  style={{
                    minHeight: 48,
                    paddingHorizontal: 15,
                    borderRadius: 24,
                    justifyContent: "center",
                    backgroundColor: selectedProjectId === null ? colors.accent : colors.surface,
                    borderWidth: 1,
                    borderColor: selectedProjectId === null ? colors.accent : colors.border,
                  }}
                >
                  <Text
                    style={{
                      color: selectedProjectId === null ? colors.ink : colors.text,
                      fontSize: 13,
                      fontWeight: selectedProjectId === null ? "700" : "600",
                    }}
                  >
                    All projects
                  </Text>
                </Pressable>
                {projects.projects.map((project) => {
                  const active = selectedProjectId === project.id;
                  return (
                    <Pressable
                      key={project.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      accessibilityLabel={`Project ${project.name}`}
                      onPress={() => {
                        actionHaptic();
                        setSelectedProjectId(project.id);
                      }}
                      style={{
                        minHeight: 48,
                        paddingHorizontal: 15,
                        borderRadius: 24,
                        justifyContent: "center",
                        backgroundColor: active ? colors.accent : colors.surface,
                        borderWidth: 1,
                        borderColor: active ? colors.accent : colors.border,
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={{
                          color: active ? colors.ink : colors.text,
                          fontSize: 13,
                          fontWeight: active ? "700" : "600",
                        }}
                      >
                        {project.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <Text style={[ui.muted, { paddingVertical: 30, textAlign: "center" }]}>
            {emptyListText(
              // Chats that a filter or search hides are known, whether or not Hermes has answered.
              projectedSessions.length ? "loaded" : state.sessionList,
              state.connection === "ready",
              filter,
              narrowed,
            )}
          </Text>
        }
        renderItem={({ item }) => {
          const flags = inventory.flags[item.id];
          const roster = fleet.roster[item.id];
          const starting = !item.unstarted ? "" : flags?.attention ? "Not started" : "Starting";
          const savedOnPhone = !!(item.session_unavailable || item.local_recovery);
          const withoutUpdates = state.chatsWithoutUpdates.includes(item.id);
          const place = [workspaceName(item.cwd || item.workspace), item.model]
            .filter(Boolean)
            .join(" · ");
          const openActions = () => {
            actionHaptic();
            selectionGeneration.current++;
            setSelected(item.id);
            setRename(item.title || "");
            setRenaming(false);
            setRenameError("");
          };
          return (
            <View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={chatRowLabel({
                  title: item.title || "Untitled session",
                  starting,
                  savedOnPhone,
                  withoutUpdates,
                  savingTitle: state.pendingSessionTitles[item.id] !== undefined,
                  flags,
                  pinned: !!item.pinned,
                  subagents: roster?.subagents,
                  processes: roster?.processes,
                  lastActive: item.last_active_at,
                  preview: item.preview,
                  place,
                })}
                onPress={() => {
                  if (item.local_recovery)
                    void (
                      item.unstarted
                        ? appManager.openUnstartedChat(item.id)
                        : appManager.openLocalRecovery(item.id, endpointEpoch)
                    ).catch((e) => {
                      if (appManager.getEndpointEpoch() === endpointEpoch)
                        Alert.alert("Could not open session", String(e));
                    });
                  else void appManager.openSession(item.id).catch(() => {});
                }}
                onLongPress={item.local_recovery ? undefined : openActions}
              >
                <View
                  style={{
                    backgroundColor: flags?.attention
                      ? colors.warningSurface
                      : flags?.running
                        ? colors.accentSurface
                        : colors.surface,
                    borderRadius: 22,
                    padding: 15,
                    gap: 8,
                    minHeight: 108,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 14,
                        backgroundColor: flags?.attention
                          ? colors.peachSurface
                          : flags?.running
                            ? colors.accentSurface
                            : colors.lavenderSurface,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Ionicons
                        name={
                          flags?.attention
                            ? "alert-circle-outline"
                            : flags?.running
                              ? "sparkles-outline"
                              : "chatbubble-ellipses-outline"
                        }
                        size={20}
                        color={
                          flags?.attention
                            ? colors.warning
                            : flags?.running
                              ? colors.accent
                              : colors.lavender
                        }
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                          // Room for the actions button.
                          marginRight: item.local_recovery ? 0 : 33,
                        }}
                      >
                        <Text
                          numberOfLines={2}
                          style={[ui.text, { flex: 1, fontSize: 16, fontWeight: "700" }]}
                        >
                          {item.title || "Untitled session"}
                        </Text>
                        <Text style={[ui.muted, { fontSize: 12 }]}>
                          {age(item.last_active_at).shown}
                        </Text>
                      </View>
                      {state.pendingSessionTitles[item.id] !== undefined && (
                        <Text style={[ui.muted, { fontSize: 12 }]}>Saving title…</Text>
                      )}
                      <Text numberOfLines={2} style={[ui.muted, { fontSize: 14, lineHeight: 20 }]}>
                        {flags?.draft ? (
                          <>
                            <Text style={{ color: colors.accent, fontWeight: "700" }}>Draft: </Text>
                            {flags.draft.replace(/\s+/g, " ")}
                          </>
                        ) : (
                          item.preview || "Open conversation"
                        )}
                      </Text>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 7,
                          flexWrap: "wrap",
                        }}
                      >
                        {flags?.attention ? (
                          <Text style={{ color: colors.warning, fontSize: 12, fontWeight: "700" }}>
                            ● Needs you
                          </Text>
                        ) : flags?.running ? (
                          <Text style={{ color: colors.accent, fontSize: 12, fontWeight: "700" }}>
                            ● Working
                          </Text>
                        ) : null}
                        {!!flags?.draft && (
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 8,
                              backgroundColor: colors.lavenderSurface,
                            }}
                          >
                            <Text
                              style={{ color: colors.lavender, fontSize: 12, fontWeight: "700" }}
                            >
                              Draft
                            </Text>
                          </View>
                        )}
                        {withoutUpdates && (
                          <Text style={{ color: colors.warning, fontSize: 12, fontWeight: "700" }}>
                            No live updates
                          </Text>
                        )}
                        {savedOnPhone && (
                          <Text style={{ color: colors.warning, fontSize: 12 }}>
                            {starting === "Starting"
                              ? "Starting…"
                              : `${starting && "Not started · "}Saved on this phone`}
                          </Text>
                        )}
                        {flags?.unread && (
                          <Text style={{ color: colors.peach, fontSize: 12 }}>● Unread</Text>
                        )}
                        {!!item.pinned && (
                          <Text style={{ color: colors.accent, fontSize: 12, fontWeight: "700" }}>
                            Pinned
                          </Text>
                        )}
                        {roster && roster.subagents > 0 && (
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 8,
                              backgroundColor: colors.lavenderSurface,
                            }}
                          >
                            <Text
                              style={{ color: colors.lavender, fontSize: 12, fontWeight: "700" }}
                            >
                              ⚡ {counted(roster.subagents, "subagent")}
                            </Text>
                          </View>
                        )}
                        {roster && roster.processes > 0 && (
                          <View
                            style={{
                              paddingHorizontal: 7,
                              paddingVertical: 2,
                              borderRadius: 8,
                              backgroundColor: colors.peachSurface,
                            }}
                          >
                            <Text style={{ color: colors.peach, fontSize: 12, fontWeight: "700" }}>
                              ⚙ {roster.processes} proc
                            </Text>
                          </View>
                        )}
                        <Text numberOfLines={1} style={[ui.muted, { flexShrink: 1, fontSize: 12 }]}>
                          {place}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              </Pressable>
              {/* Beside the row and not in it, so that a screen reader finds it. */}
              {!item.local_recovery && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Actions for ${item.title || "Untitled session"}`}
                  onPress={openActions}
                  style={{
                    position: "absolute",
                    top: 1,
                    right: 0,
                    width: 48,
                    height: 48,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
                </Pressable>
              )}
            </View>
          );
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="New chat"
        onPress={openCreate}
        style={{
          position: "absolute",
          right: 24,
          bottom: 20,
          minHeight: 56,
          borderRadius: 20,
          paddingHorizontal: 20,
          backgroundColor: colors.accent,
          flexDirection: "row",
          alignItems: "center",
          gap: 9,
          elevation: 4,
        }}
      >
        <Ionicons name="add" size={22} color={colors.ink} />
        <Text style={{ color: colors.ink, fontSize: 15, fontWeight: "700" }}>New chat</Text>
      </Pressable>
      <View style={{ position: "absolute", left: 20, right: 20, bottom: 88 }}>
        <UndoBar
          offer={archived}
          onClose={(done) => setArchived((offer) => (offer === done ? null : offer))}
        />
      </View>
      <AttentionInboxSheet
        visible={visible && attentionOpen}
        items={attentionItems}
        checkedCount={fleet.checkedCount}
        totalEligibleCount={fleet.totalEligibleCount}
        failedSessionIds={fleet.failedSessionIds}
        partialCoverage={fleet.partialCoverage}
        approvalDiscoverySupported={fleet.approvalDiscoverySupported}
        fleetError={fleet.error}
        refreshing={fleet.refreshing}
        connected={state.connection === "ready"}
        onClose={() => setAttentionOpen(false)}
        onJumpToSession={(sid) => {
          if (appManager.getEndpointEpoch() !== endpointEpoch) return;
          setAttentionOpen(false);
          void appManager.openSession(sid).catch(() => {});
        }}
        onRespondApproval={async (item, choice) => {
          const epoch = endpointEpoch;
          appManager.assertEndpointEpoch(epoch);
          await appManager.respondApproval(item.sessionId, item.promptId, choice, {
            expectedGeneration: item.executionGeneration,
            expectedOrigin: item.origin ?? appManager.getConfiguredOrigin(),
            revalidate: true,
          });
          if (appManager.getEndpointEpoch() === epoch) {
            await fleetStore.refresh(epoch);
          }
        }}
        onRespondClarify={async (item, answer) => {
          const epoch = endpointEpoch;
          appManager.assertEndpointEpoch(epoch);
          await appManager.respondClarify(item.sessionId, item.promptId, answer, {
            expectedGeneration: item.executionGeneration,
            expectedOrigin: item.origin ?? appManager.getConfiguredOrigin(),
            revalidate: true,
          });
          if (appManager.getEndpointEpoch() === epoch) {
            await fleetStore.refresh(epoch);
          }
        }}
        onLockClarify={async (item, qid, answer) => {
          const epoch = endpointEpoch;
          appManager.assertEndpointEpoch(epoch);
          const result = await appManager.lockClarifyQuestion(item.sessionId, item.promptId, qid, {
            answer,
            expectedGeneration: item.executionGeneration,
            expectedOrigin: item.origin ?? appManager.getConfiguredOrigin(),
          });
          if (appManager.getEndpointEpoch() === epoch && result.locked && !result.expired) {
            await fleetStore.refresh(epoch);
          }
          return {
            locked: result.locked,
            expired: result.expired,
            remaining: result.remaining,
          };
        }}
        onRevalidateItem={async (item) => {
          await fleetStore.retrySessions([item.sessionId], endpointEpoch);
        }}
        onRetrySessions={async (sessionIds) => {
          await fleetStore.retrySessions(sessionIds, endpointEpoch);
        }}
        onApprovalViewed={handleApprovalViewed}
      />
      <BriefingSheet
        visible={visible && briefingOpen}
        endpointEpoch={endpointEpoch}
        runningCount={inventory.counts.running}
        attentionCount={attentionItems.length}
        subagentCount={fleet.activeSubagents}
        processCount={fleet.activeProcesses}
        cronCount={ops.cronJobs.length}
        recentTitles={state.sessions.slice(0, 5).map((s) => String(s.title ?? "Untitled"))}
        sinceYouLeft={sinceYouLeftModel}
        lastReviewedAt={lastReviewedAt}
        refreshing={fleet.refreshing}
        onClose={() => setBriefingOpen(false)}
        onOpenAttention={() => {
          setBriefingOpen(false);
          setAttentionOpen(true);
        }}
        onOpenOps={() => {
          setBriefingOpen(false);
          onOps();
        }}
        onOpenSession={(sid) => {
          if (appManager.getEndpointEpoch() !== endpointEpoch) return;
          setBriefingOpen(false);
          void appManager.openSession(sid).catch(() => {});
        }}
        onRetrySession={(sid) => {
          void fleetStore.retrySessions([sid], endpointEpoch);
        }}
        onRetryAllFailed={
          fleet.failedSessionIds.length > 0
            ? () => {
                void fleetStore.retrySessions(fleet.failedSessionIds, endpointEpoch);
              }
            : undefined
        }
        onMarkReviewed={() => {
          if (appManager.getEndpointEpoch() !== endpointEpoch) return;
          saveReviewed(() => markSinceYouLeftReviewed(configuredOrigin, Date.now()));
        }}
        onClearHistory={() => {
          if (appManager.getEndpointEpoch() !== endpointEpoch) return;
          saveReviewed(() => clearSinceYouLeftHistory(configuredOrigin));
        }}
      />
      <Sheet
        visible={visible && creatingHere}
        title={
          createPanel === "workspace"
            ? "Choose workspace"
            : createPanel === "model"
              ? "Choose model"
              : "New chat"
        }
        onClose={closeCreate}
        onBack={createPanel === "main" ? undefined : () => setCreatePanel("main")}
        closeDisabled={createBusy}
      >
        {createPanel === "main" ? (
          <View style={{ padding: 24, gap: 14 }}>
            <Text style={ui.muted}>Choose a workspace and model, or use the gateway defaults.</Text>
            <ChoiceCard
              disabled={createBusy}
              label="Workspace"
              value={workspace || "Gateway default workspace"}
              onPress={() => {
                actionHaptic();
                setCreatePanel("workspace");
              }}
            />
            <ChoiceCard
              disabled={createBusy}
              label="Model"
              value={
                model
                  ? `${model.model} · ${model.providerName}`
                  : modelDefault
                    ? `Gateway default · ${modelDefault}`
                    : "Gateway default model"
              }
              onPress={() => {
                actionHaptic();
                setCreatePanel("model");
              }}
            />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Button
                  label={createBusy ? "Starting…" : "Start chat"}
                  disabled={createBusy || createUncertain}
                  onPress={() => startCreate(false)}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Start voice conversation"
                accessibilityState={{ disabled: createBusy || createUncertain }}
                disabled={createBusy || createUncertain}
                onPress={() => startCreate(true)}
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.raised,
                  opacity: createBusy || createUncertain ? 0.5 : 1,
                }}
              >
                <Ionicons name="pulse-outline" size={23} color={colors.accent} />
              </Pressable>
            </View>
            {createUncertain && (
              <Button
                secondary
                label="Review chat list"
                onPress={() => {
                  setCreateUncertain(false);
                  setCreating(false);
                }}
              />
            )}
          </View>
        ) : createPanel === "workspace" ? (
          <View style={{ paddingHorizontal: 24, paddingBottom: 24, gap: 12, flexShrink: 1 }}>
            <TextInput
              accessibilityLabel="Search recent workspaces"
              autoCapitalize="none"
              autoCorrect={false}
              value={workspaceSearch}
              onChangeText={setWorkspaceSearch}
              placeholder="Search recent workspaces"
              placeholderTextColor={colors.muted}
              style={ui.input}
            />
            <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 360 }}>
              <ChoiceOption
                label="Gateway default workspace"
                checked={!workspace}
                onPress={() => {
                  actionHaptic();
                  setWorkspace("");
                  setCreatePanel("main");
                }}
              />
              {filterWorkspaces(workspaces, workspaceSearch).map((cwd) => (
                <ChoiceOption
                  key={cwd}
                  label={cwd}
                  checked={workspace === cwd}
                  onPress={() => {
                    actionHaptic();
                    setWorkspace(cwd);
                    setCreatePanel("main");
                  }}
                />
              ))}
              {!filterWorkspaces(workspaces, workspaceSearch).length && (
                <Text style={ui.muted}>
                  {workspaces.length
                    ? "No workspaces match your search."
                    : "No recent workspaces yet."}
                </Text>
              )}
            </ScrollView>
            <Button label="Back" secondary onPress={() => setCreatePanel("main")} />
          </View>
        ) : (
          <View style={{ paddingHorizontal: 24, paddingBottom: 24, gap: 12, flexShrink: 1 }}>
            <ModelPicker
              options={modelOptions}
              selected={model}
              onSelect={(value) => {
                actionHaptic();
                setModel(value);
                setCreatePanel("main");
              }}
              query={modelSearch}
              onQuery={setModelSearch}
              state={modelLoad}
              retry={() => setModelRetry((n) => n + 1)}
              defaultLabel={
                modelDefault ? `Gateway default · ${modelDefault}` : "Gateway default model"
              }
              allowDefault
              maxHeight={360}
            />
            <Button label="Back" secondary onPress={() => setCreatePanel("main")} />
          </View>
        )}
      </Sheet>
      <Sheet
        visible={visible && !!selected}
        title={renaming ? "Rename session" : "Session options"}
        closeDisabled={renameBusy}
        onBack={renaming ? cancelRename : undefined}
        onClose={() => {
          selectionGeneration.current++;
          setSelected(null);
          setRenaming(false);
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 24, gap: 10 }}
        >
          {renaming ? (
            <>
              <View
                style={[
                  ui.input,
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    paddingVertical: 0,
                    paddingHorizontal: 0,
                  },
                ]}
              >
                <TextInput
                  ref={renameInput}
                  accessibilityLabel="Session title"
                  autoFocus
                  editable={!renameBusy}
                  value={rename}
                  onChangeText={(value) => {
                    setRename(value);
                    setRenameError("");
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 48,
                    paddingHorizontal: 14,
                    color: colors.text,
                    fontSize: 16,
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear session title"
                  accessibilityState={{ disabled: renameBusy || !rename }}
                  disabled={renameBusy || !rename}
                  onPress={() => {
                    setRename("");
                    setRenameError("");
                    renameInput.current?.focus();
                  }}
                  style={{
                    width: 48,
                    height: 48,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: renameBusy || !rename ? 0.4 : 1,
                  }}
                >
                  <Ionicons name="close-circle" size={24} color={colors.muted} />
                </Pressable>
              </View>
              {!!renameError && <Text style={{ color: colors.warning }}>{renameError}</Text>}
              <Button
                label={renameBusy ? "Saving…" : "Save"}
                disabled={renameBusy || !rename.trim()}
                onPress={() => {
                  if (!selected || !rename.trim() || renameBusy) return;
                  actionHaptic();
                  const target = selected,
                    epoch = endpointEpoch,
                    title = rename.trim(),
                    selection = ++selectionGeneration.current;
                  if (appManager.getEndpointEpoch() !== epoch) return;
                  setSelected(null);
                  setRenaming(false);
                  void appManager.mutate(target, "rename", { title }).catch((e) => {
                    if (appManager.getEndpointEpoch() !== epoch) return;
                    const message = e instanceof Error ? e.message : "Please try again.";
                    if (
                      selectionGeneration.current === selection &&
                      !appManager.getState().activeSessionId
                    ) {
                      setSelected(target);
                      setRenaming(true);
                      setRename(title);
                      setRenameError(message);
                    } else Alert.alert("Could not rename session", message);
                  });
                }}
              />
              <Button label="Cancel" secondary disabled={renameBusy} onPress={cancelRename} />
            </>
          ) : (
            <>
              <Action
                label="Rename"
                icon="pencil"
                tone="#AFD9F5"
                onPress={() => {
                  setRename(selectedRow?.title || "");
                  setRenameError("");
                  setRenaming(true);
                }}
              />
              <Action
                label={selectedRow?.pinned ? "Unpin" : "Pin"}
                icon="pin"
                tone="#B5E6CB"
                onPress={() => {
                  if (!selected) return;
                  const epoch = endpointEpoch;
                  const work = appManager.mutate(selected, "sidebar", {
                    pinned: !selectedRow?.pinned,
                  });
                  setSelected(null);
                  void work.catch((error) => {
                    if (appManager.getEndpointEpoch() === epoch)
                      Alert.alert(
                        "Could not update session",
                        error instanceof Error ? error.message : "Please try again.",
                      );
                  });
                }}
              />
              <Action
                label="Archive"
                icon="archive"
                tone="#F2C477"
                onPress={() => void archive()}
              />
              <Action
                label="Delete"
                icon="trash"
                tone="#F59C95"
                onPress={() => {
                  const generation = selectionGeneration.current,
                    epoch = endpointEpoch;
                  Alert.alert(
                    "Delete session?",
                    "This deletes the session and discards its unsent draft and attachments.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Delete",
                        style: "destructive",
                        onPress: () => {
                          if (
                            generation === selectionGeneration.current &&
                            appManager.getEndpointEpoch() === epoch &&
                            selectedRef.current === selected
                          ) {
                            actionHaptic();
                            void action("delete", {}, { discardDraft: true });
                          }
                        },
                      },
                    ],
                  );
                }}
              />
            </>
          )}
        </ScrollView>
      </Sheet>
    </View>
  );
}

function Action({
  label,
  icon,
  tone,
  onPress,
}: {
  label: string;
  icon: "pencil" | "pin" | "archive" | "trash";
  tone: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        actionHaptic();
        onPress();
      }}
      style={{
        minHeight: 56,
        backgroundColor: colors.raised,
        borderRadius: 16,
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        paddingHorizontal: 16,
      }}
    >
      <Ionicons name={icon} size={21} color={tone} />
      <Text style={{ color: tone, fontSize: 16, fontWeight: "700" }}>{label}</Text>
    </Pressable>
  );
}

function ChoiceCard({
  label,
  value,
  onPress,
  disabled,
}: {
  label: string;
  value: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        backgroundColor: colors.raised,
        borderRadius: 16,
        padding: 16,
        minHeight: 72,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
      }}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={ui.label}>{label}</Text>
        <Text numberOfLines={2} style={ui.text}>
          {value}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.muted} />
    </Pressable>
  );
}
function ChoiceOption({
  label,
  checked,
  onPress,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      onPress={onPress}
      style={{
        minHeight: 48,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderColor: colors.border,
      }}
    >
      <Text style={{ color: checked ? colors.accent : colors.text }}>
        {checked ? "✓ " : ""}
        {label}
      </Text>
    </Pressable>
  );
}
