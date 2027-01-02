import { ReasoningPicker } from "../components/ReasoningPicker";
import {
  conversationModes,
  currentConversationMode,
  modeAvailable,
  ModeConfirmationOwner,
  type ConversationMode,
} from "../components/conversationModes";
import { Sheet } from "../components/Sheet";
import { ChatComposer, type Attachment, type ShownChat } from "../components/ChatComposer";
import { DeliverySheet } from "../components/DeliverySheet";
import { MessageActionSheet, type MessageActionTarget } from "../components/MessageActionSheet";
import { lastOwnTurn, turnOf, type OwnTurn } from "../components/lastTurn";
import {
  appendQuote,
  findLoadedMessages,
  highlightParts,
  nextMatchKey,
} from "../components/chatActions";
import { FindJump } from "../components/findJump";
import { mobileTelemetry } from "../state/mobileTelemetry";
import { actionHaptic } from "../components/haptics";
import { ChatTools } from "../components/ChatTools";
import { FollowLatest, isNearBottom } from "../components/followLatest";
import { longPress } from "../components/longPress";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Alert,
  AppState,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { safeAreaKeyboardOffset } from "../components/keyboardOffset";
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import {
  appManager,
  IMAGE_TOO_LARGE,
  isProvisionalSessionId,
  useAppStore,
  type AppState as StoreState,
} from "../state";
import { historyRowKey } from "../state/reducer";
import { colors } from "../theme";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Button, Card, ui } from "../components/UI";
import { useBack } from "../components/useBack";
import { extractImages, extractUserImages, isUnsavedImage } from "../components/images";
import {
  setShowActivity,
  useShowActivity,
  getSpeakReplies,
  subscribeSpeakReplies,
  getBackgroundAudio,
  subscribeBackgroundAudio,
} from "../preferences";
import { showHistoryMessage, historyMessageContent } from "../components/activityVisibility";
import { ModelPicker, type LoadState } from "../components/ModelPicker";
import { NextRequest } from "../components/NextRequest";
import { mobileModelChoices, type ModelChoice } from "../components/selections";
import { SpeechOwner, type SpeechLease } from "../components/speechOwner";
import { VoicePlayback } from "../components/voicePlayback";
import { nativeVoicePlayback } from "../components/voicePlaybackNative";
import { speechParts, speechText } from "../components/voiceText";
import { TypedSpeechWatcher } from "../components/typedSpeechWatcher";
import { conversationDiagnostics, useRenderCounter } from "../state/conversationDiagnostics";
import { VoiceSheet } from "../components/VoiceSheet";
import { consumeVoiceEntry, subscribeVoiceEntry } from "../components/newSessionIntent";
import { VoiceEntryTransaction } from "../components/voiceEntryTransaction";
import { VoiceCreateFlights } from "../components/voiceCreateFlights";
import { addRoomImages, visibleRoomImages, type RoomImages } from "../components/roomImages";
import { TaskTray } from "../components/TaskTray";
import { TaskRequestFences } from "../components/taskRequestFence";
import { taskStore } from "../state/taskStore";
import { fleetStore } from "../state/fleetStore";
import { readAgentRequest, type AnswerOutcome } from "../components/agentRequest";
import { useCommandRisk } from "../components/CommandRisk";
import { RequestAnswer } from "../components/RequestAnswer";
import { AskAbout } from "../components/AskAbout";
import { holdTaps } from "../components/tapGuard";
import { useChatReset } from "../components/useChatReset";
import { useConnectionGrace } from "../components/useConnectionGrace";
import Ionicons from "@expo/vector-icons/Ionicons";
import { formatUsage, localMessageStatusLabel } from "../components/status";
import { LongText } from "../components/LongText";
import { MessageLinks } from "../components/MessageLinks";
import { MessageMarkdown } from "../components/MessageMarkdown";
import { splitStreamingMarkdown } from "../components/streamingMarkdown";
import { DiffView } from "../components/DiffView";
import { ChangesSheet } from "../components/ChangesSheet";
import { ContextXRaySheet } from "../components/ContextXRaySheet";
import { ExportChat } from "../components/ExportChat";
import { DisplayPeekCard } from "../components/DisplayPeekCard";
import {
  MoaProgressPill,
  ReviewSummaryCard,
  RiskAlertBanner,
  TodoProgressPill,
} from "../components/ChatSupervisionBanners";
import { describeError } from "../components/describeError";
import { showError } from "../components/showError";
import { startUpload, useUploadCancel } from "../components/imageUpload";
import { sizeText, withFiles } from "../components/fileAttachments";
import { pickFile } from "../sharing/phoneFiles";
import { activityRows, objectKey, type ActivityRow } from "../components/activityRows";
const EMPTY_ALIAS_DRAFTS: Record<string, string> = {};
type Obj = Record<string, any>;
type TimelineItem = { key: string; kind: string; value?: unknown };
/** The place of the text that streams in. Its row reads the text itself. */
const STREAMING_ITEM: TimelineItem = { key: "live", kind: "message", value: null };
const timelineKey = (item: TimelineItem) => item.key;
const timelineStyle = { padding: 18, paddingBottom: 24, flexGrow: 1 };
const timelineHeaderStyle = { paddingBottom: 14 };
const timelineFooterStyle = { paddingTop: 10 };
/** What stands above the messages. It scrolls, so that it cannot take their space. */
function Notices({ children }: { children: ReactNode }) {
  const [height, setHeight] = useState(0);
  const { fontScale } = useWindowDimensions();
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      persistentScrollbar
      onContentSizeChange={(_width, next) => setHeight(next)}
      style={{ flexGrow: 0, flexShrink: 1000, minHeight: Math.min(height, 60 * fontScale) }}
    >
      {children}
    </ScrollView>
  );
}
function TimelineSeparator() {
  // Keep spacing inside each cell so virtual spacers don't add gaps on prepend.
  return <View style={{ height: 14 }} />;
}
const obj = (x: unknown): Obj => (x && typeof x === "object" ? (x as Obj) : {});
const text = (x: unknown): string =>
  typeof x === "string"
    ? x
    : Array.isArray(x)
      ? x.map(text).filter(Boolean).join("\n")
      : x && typeof x === "object"
        ? text(obj(x).text ?? obj(x).content ?? obj(x).message ?? "")
        : "";
const pretty = (x: unknown) => (typeof x === "string" ? x : (JSON.stringify(x, null, 2) ?? ""));
function historyImages(message: Obj, showActivity: boolean) {
  const content = historyMessageContent(message, showActivity);
  return message.role === "user" ? extractUserImages(content) : extractImages(content);
}

/** An image that the gateway sent as bytes. */
function InlineImage({ uri, light }: { uri: string | null; light: boolean }) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const unsaved = !!uri && isUnsavedImage(uri);
  if (!uri || unsaved || uri === failedUri)
    return (
      <Text style={light ? { color: colors.ink, fontSize: 13 } : ui.muted}>
        {unsaved
          ? "Image not kept on this phone. Open this chat while connected to see it."
          : "Image unavailable"}
      </Text>
    );
  return (
    <Image
      source={{ uri }}
      accessibilityLabel="Attached image"
      resizeMode="contain"
      style={{ width: 220, height: 220 }}
      onError={() => setFailedUri(uri)}
    />
  );
}

const unreadableRow = (kind: string) => (
  <Text style={[ui.muted, { padding: 8 }]}>
    {kind === "prompt"
      ? "Hermes is waiting for an answer that this app could not show. Answer it on your PC."
      : kind === "local"
        ? "This message could not be shown. It is kept on this phone."
        : "This message could not be shown. It is still in the chat on your PC."}
  </Text>
);
const StreamingMessage = memo(function StreamingMessage({
  sessionId,
  onActions,
  searchQuery,
  focused,
}: {
  sessionId: string;
  onActions: (target: MessageActionTarget) => void;
  searchQuery: string;
  focused: boolean;
}) {
  useRenderCounter("live_message");
  const liveText = useAppStore((s) => s.chats[sessionId]?.liveText ?? "");
  const [revealedImageUrls, setRevealedImageUrls] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setRevealedImageUrls(new Set());
  }, [sessionId]);
  const onRevealImage = useCallback((url: string) => {
    setRevealedImageUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);
  const { settled, tail } = useMemo(() => splitStreamingMarkdown(liveText), [liveText]);
  if (!liveText) return null;
  return (
    <Pressable
      {...longPress("show message actions", () => {
        actionHaptic();
        onActions({ content: liveText, canRead: false });
      })}
    >
      <View
        style={{
          alignSelf: "stretch",
          maxWidth: "100%",
          backgroundColor: colors.surface,
          padding: 16,
          borderRadius: 23,
          borderTopLeftRadius: 7,
          ...(focused ? { borderColor: colors.accent, borderWidth: 2 } : {}),
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Ionicons name="sparkles" size={14} color={colors.accent} />
          <Text style={{ color: colors.accent, fontWeight: "700", fontSize: 12 }}>Hermes</Text>
        </View>
        <ErrorBoundary name="Message" fallback={unreadableRow("live")} resetKey={liveText}>
          {(tail ? [...settled, tail] : settled).map((block, index) => (
            <MessageMarkdown
              key={index}
              content={block}
              live={index === settled.length}
              searchQuery={searchQuery}
              revealedImageUrls={revealedImageUrls}
              onRevealImage={onRevealImage}
            />
          ))}
        </ErrorBoundary>
        <View
          style={{
            flexDirection: "row",
            alignSelf: "flex-end",
            marginBottom: -12,
            marginRight: -8,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy message"
            onPress={() => void Clipboard.setStringAsync(liveText)}
            style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="copy-outline" size={17} color={colors.muted} />
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
});

const Message = memo(function Message({
  value,
  sessionId,
  showActivity,
  onReadReply,
  onActions,
  searchQuery,
  focused,
}: {
  value: unknown;
  sessionId: string;
  showActivity: boolean;
  onReadReply: (text: string) => void;
  onActions: (target: MessageActionTarget) => void;
  searchQuery: string;
  focused: boolean;
}) {
  const [showReasoning, setShowReasoning] = useState(false);
  const [revealedImageUrls, setRevealedImageUrls] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setRevealedImageUrls(new Set());
  }, [sessionId]);
  const onRevealImage = useCallback((url: string) => {
    setRevealedImageUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);
  const m = obj(value),
    extracted = historyImages(m, showActivity),
    content = extracted.text,
    user = m.role === "user";
  if (!content && !extracted.images.length && !m.reasoning) return null;
  return (
    <Pressable
      {...(content &&
        longPress("show message actions", () => {
          actionHaptic();
          onActions({
            content,
            canRead: !user && m.role === "assistant" && m.row_id != null,
            rowId: m.row_kind === "compaction" ? undefined : m.row_id,
          });
        }))}
    >
      <View
        style={{
          alignSelf: user ? "flex-end" : "stretch",
          maxWidth: user ? "88%" : "100%",
          backgroundColor: user ? colors.userBubble : colors.surface,
          padding: 16,
          borderRadius: 23,
          ...(focused ? { borderColor: colors.accent, borderWidth: 2 } : {}),
          ...(user ? { borderTopRightRadius: 7 } : { borderTopLeftRadius: 7 }),
        }}
      >
        {!user && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Ionicons name="sparkles" size={14} color={colors.accent} />
            <Text style={{ color: colors.accent, fontWeight: "700", fontSize: 12 }}>
              {m.row_kind === "compaction"
                ? "Compaction"
                : m.role === "tool"
                  ? `Tool · ${m.name ?? "Result"}`
                  : m.role === "system"
                    ? "Notice"
                    : "Hermes"}
            </Text>
          </View>
        )}
        {showActivity && !!m.reasoning && (
          <View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reasoning"
              accessibilityState={{ expanded: showReasoning }}
              onPress={() => setShowReasoning(!showReasoning)}
              style={{ minHeight: 48, justifyContent: "center" }}
            >
              <Text style={{ color: user ? colors.ink : colors.accent }}>
                {showReasoning ? "▾" : "▸"} Reasoning
              </Text>
            </Pressable>
            {showReasoning && (
              <Text selectable style={user ? { color: colors.ink } : ui.muted}>
                {String(m.reasoning)}
              </Text>
            )}
          </View>
        )}
        {extracted.images.map((image, i) =>
          user || image?.startsWith("data:image/") ? (
            <InlineImage key={i} uri={image} light={user} />
          ) : image ? (
            <ToolImage key={i} sessionId={sessionId} path={image} />
          ) : null,
        )}
        {!!content && m.role === "tool" ? (
          <LongText text={content} style={ui.text} searchQuery={searchQuery} />
        ) : (
          !!content && (
            <MessageMarkdown
              content={content}
              user={user}
              searchQuery={searchQuery}
              revealedImageUrls={revealedImageUrls}
              onRevealImage={onRevealImage}
            />
          )
        )}
        <View
          style={{
            flexDirection: "row",
            alignSelf: "flex-end",
            marginBottom: -12,
            marginRight: -8,
          }}
        >
          {!user && m.role === "assistant" && m.row_id != null && !!content && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Read this reply aloud"
              onPress={() => onReadReply(content)}
              style={{
                alignSelf: "flex-end",
                width: 48,
                height: 48,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="volume-medium-outline" size={19} color={colors.muted} />
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy message"
            onPress={() => void Clipboard.setStringAsync(content)}
            style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="copy-outline" size={17} color={user ? colors.ink : colors.muted} />
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
});
const ToolImage = memo(function ToolImage({
  sessionId,
  path,
  light = false,
}: {
  sessionId: string;
  path: string;
  light?: boolean;
}) {
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    setUri(null);
    setFailed("");
    void appManager
      .readImage(sessionId, path, controller.signal)
      .then((result: string) => {
        if (live) setUri(result);
      })
      .catch((error) => {
        if (live)
          setFailed(error?.message === IMAGE_TOO_LARGE ? IMAGE_TOO_LARGE : "Image unavailable");
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [sessionId, path]);
  return uri ? (
    <Image
      source={{ uri }}
      accessibilityLabel={light ? "Attached image" : "Tool image"}
      resizeMode="contain"
      style={{ width: "100%", height: 220 }}
    />
  ) : (
    <Text style={light ? { color: colors.ink, fontSize: 13 } : ui.muted}>
      {failed || "Loading image…"}
    </Text>
  );
});
const ActivityItem = memo(function ActivityItem({
  index,
  sessionId,
}: {
  index: number;
  sessionId: string;
}) {
  const value = useAppStore((s) => s.chats[sessionId]?.blocks[index]);
  return (
    <ErrorBoundary name="Message" fallback={unreadableRow("activity")} resetKey={value}>
      <Activity value={value} sessionId={sessionId} />
    </ErrorBoundary>
  );
});
function Activity({ value, sessionId }: { value: unknown; sessionId: string }) {
  const event = obj(value),
    payload = obj(event.payload),
    [open, setOpen] = useState(false),
    type = String(event.type ?? "");
  if (!/reasoning|thinking|tool\.|todo|subagent|status|error|notice|interim/.test(type))
    return null;
  const isTool = type.startsWith("tool.");
  const title = isTool ? `Tool · ${payload.name ?? "Working"}` : type.replace(/\./g, " · ");
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ minHeight: 48, justifyContent: "center" }}
      >
        <Text
          style={{
            color: type === "error" ? colors.danger : colors.accent,
            fontWeight: "700",
          }}
        >
          {open ? "▾" : "▸"} {title}
        </Text>
      </Pressable>
      {isTool && payload.message && <Text style={ui.muted}>{String(payload.message)}</Text>}
      {isTool && typeof payload.percent === "number" && (
        <Text style={ui.muted}>{payload.percent}%</Text>
      )}
      {open && (
        <>
          <LongText
            copy
            style={ui.muted}
            text={
              isTool
                ? [
                    payload.args ? `Arguments: ${pretty(payload.args)}` : payload.args_text,
                    payload.summary,
                    payload.result_text ?? (payload.result ? pretty(payload.result) : ""),
                  ]
                    .filter(Boolean)
                    .join("\n\n")
                : text(payload) || pretty(payload)
            }
          />
          {!!payload.inline_diff && <DiffView diff={String(payload.inline_diff)} compact />}
          {!!payload.image_path && (
            <ToolImage sessionId={sessionId} path={String(payload.image_path)} />
          )}
        </>
      )}
    </Card>
  );
}
function LocalMessage({
  value,
  sessionId,
  onActions,
  onStatus,
  searchQuery = "",
  focused = false,
}: {
  value: unknown;
  sessionId: string;
  onActions?: (target: MessageActionTarget) => void;
  /** Shows what happened to the messages of this chat. */
  onStatus?: () => void;
  searchQuery?: string;
  focused?: boolean;
}) {
  const item = obj(value);
  const status = localMessageStatusLabel(String(item.status));
  return (
    <Pressable
      {...(onActions &&
        item.text &&
        longPress("show message actions", () => {
          actionHaptic();
          onActions({ content: String(item.text), canRead: false });
        }))}
      style={{
        alignSelf: "flex-end",
        maxWidth: "88%",
        backgroundColor: colors.userBubble,
        borderRadius: 23,
        borderTopRightRadius: 7,
        padding: 16,
        gap: 6,
        ...(focused ? { borderColor: colors.accent, borderWidth: 2 } : {}),
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${status}. Delivery history`}
        disabled={!onStatus}
        hitSlop={{ top: 16, bottom: 14, left: 16, right: 16 }}
        onPress={onStatus}
      >
        <Text style={{ color: colors.ink, fontSize: 12, fontWeight: "700" }}>
          {status}
          {onStatus ? " ›" : ""}
        </Text>
      </Pressable>
      {!!item.text && (
        <Text selectable={!onActions} style={{ color: colors.ink, fontSize: 16, lineHeight: 24 }}>
          {highlightParts(String(item.text), searchQuery).map((part, index) => (
            <Text
              key={index}
              style={
                part.match ? { backgroundColor: colors.warning, color: colors.ink } : undefined
              }
            >
              {part.text}
            </Text>
          ))}
        </Text>
      )}
      {(item.attachments ?? []).map((attachment: any, i: number) => (
        <ToolImage key={i} sessionId={sessionId} path={attachment.path} light />
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Copy sent text"
        onPress={() => void Clipboard.setStringAsync(String(item.text ?? ""))}
        style={{
          alignSelf: "flex-end",
          width: 48,
          height: 48,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: -12,
          marginRight: -8,
        }}
      >
        <Ionicons name="copy-outline" size={17} color={colors.ink} />
      </Pressable>
    </Pressable>
  );
}
function Prompt({
  value,
  id,
  endpointEpoch,
  onAnswered,
}: {
  value: unknown;
  id: string;
  endpointEpoch: number;
  onAnswered: () => void;
}) {
  const p = obj(value);
  const promptId = String(p.prompt_id ?? p.id ?? "");
  const request = useMemo(() => readAgentRequest(value), [value]);
  const clarify = request.kind === "clarify";
  const connected = useAppStore((state) => state.connection === "ready");
  const risk = useCommandRisk(request.command);
  useEffect(() => {
    if (!clarify && promptId) {
      fleetStore.markApprovalReceived(id, promptId, endpointEpoch);
    }
  }, [clarify, id, promptId, endpointEpoch]);
  const answered = async (sending: Promise<AnswerOutcome>) => {
    const outcome = await sending;
    onAnswered();
    return outcome;
  };
  return (
    <Card
      style={{
        borderColor: !clarify && risk.level === "high" ? colors.danger : colors.warning,
        borderWidth: 1,
        backgroundColor: colors.warningSurface,
      }}
    >
      <Text style={{ color: colors.warning, fontWeight: "700" }}>
        {clarify ? "Question from Hermes" : "Approval needed"}
      </Text>
      <RequestAnswer
        key={`${id}:${promptId}:${p.execution_generation}`}
        sessionId={id}
        request={request}
        risk={risk}
        disabled={!connected}
        onApprove={(choice, include) =>
          answered(appManager.respondApproval(id, promptId, choice, { include }))
        }
        onAnswer={(answer) => answered(appManager.respondClarify(id, promptId, answer))}
        onLock={async (questionId, answer) => {
          const outcome = await appManager.lockClarifyQuestion(id, promptId, questionId, {
            answer,
          });
          if (outcome.locked && outcome.remaining === 0) onAnswered();
          return outcome;
        }}
      />
      {!clarify && (
        <AskAbout
          key={promptId}
          sessionId={id}
          promptId={promptId}
          request={request}
          disabled={!connected}
        />
      )}
    </Card>
  );
}
/**
 * A request that comes or goes moves the answers of the others, maybe under a finger on its way. The
 * reply to a side question moves them too.
 */
function useStillAnswers(sessionId: string, prompts: unknown[] = [], replies: unknown[] = []) {
  const requests =
    prompts.length &&
    [...prompts.map((prompt) => obj(prompt).prompt_id ?? obj(prompt).id), replies.length].join(
      "\n",
    );
  const before = useRef({ sessionId, requests });
  useLayoutEffect(() => {
    if (before.current.sessionId === sessionId && before.current.requests !== requests) holdTaps();
    before.current = { sessionId, requests };
  }, [sessionId, requests]);
}
function shownChat(state: StoreState): ShownChat | undefined {
  const chat = state.chats[state.activeSessionId ?? ""];
  if (!chat) return undefined;
  const { liveText, blocks: _blocks, ...shown } = chat;
  return { ...shown, streaming: !!liveText };
}
export function ChatScreen({ onSetup }: { onSetup: () => void }) {
  const insets = useSafeAreaInsets();
  useRenderCounter("chat_screen");
  useBack(true, appManager.goHome);

  const connectionGrace = useConnectionGrace();
  const showActivity = useShowActivity();
  const state = useAppStore((s) => ({
      activeSessionId: s.activeSessionId,
      row: s.sessions.find((row) => row.id === s.activeSessionId),
      pendingTitle: s.pendingSessionTitles[s.activeSessionId ?? ""],
      archivedTitle: s.archivedTitles[s.activeSessionId ?? ""],
      // Only the card for a chat that did not start needs to know, so typing changes nothing here.
      unsentText:
        !!s.chats[s.activeSessionId ?? ""]?.createError &&
        !!s.drafts[s.activeSessionId ?? ""]?.trim(),
      connection: s.connection,
      error: s.error,
      historyOpenError: s.historyOpenError,
      endpointEpoch: appManager.getEndpointEpoch(),
      navigationRevision: appManager.getNavigationRevision(),
    })),
    id = state.activeSessionId!,
    chat = useAppStore(shownChat),
    { row, endpointEpoch, navigationRevision } = state,
    // A chat that is back in the list is no longer archived.
    archivedTitle = row ? undefined : state.archivedTitle,
    displayedTitle = state.pendingTitle ?? row?.title ?? archivedTitle;
  const sessionOutbox = useAppStore((s) =>
    s.outbox.filter((item) => item.session_id === s.activeSessionId),
  );
  const aliasDrafts = useAppStore((s) => {
    const aliases = s.chats[s.activeSessionId ?? ""]?.draftAlternatives;
    if (!aliases?.length) return EMPTY_ALIAS_DRAFTS;
    const result: Record<string, string> = {};
    for (const aliasId of aliases) result[aliasId] = s.drafts[aliasId] ?? "";
    return result;
  });
  const attachments = chat?.draftAttachments ?? [];
  const setAttachments = (value: Attachment[] | ((current: Attachment[]) => Attachment[])) => {
    assertEndpoint();
    void appManager
      .setDraftAttachments(id, value)
      .catch(() => Alert.alert("Could not save draft images", "Keep the app open and try again."));
  };
  const [voiceImages, setVoiceImages] = useState<RoomImages | null>(null);
  const visit = { epoch: endpointEpoch, navigation: navigationRevision };
  const cancelUpload = useUploadCancel(visit);
  const [bottom, setBottom] = useState(true),
    [settings, setSettings] = useState(false),
    [deliveriesOpen, setDeliveriesOpen] = useState(false),
    [changesOpen, setChangesOpen] = useState(false),
    [contextOpen, setContextOpen] = useState(false),
    [voice, setVoice] = useState<{
      reply?: string;
      lease: SpeechLease;
      sessionId: string;
      origin: string;
      epoch: number;
      revision: number;
      owner: SpeechOwner;
    } | null>(null),
    [showSavedText, setShowSavedText] = useState(false),
    [title, setTitle] = useState(""),
    [model, setModel] = useState<ModelChoice | null>(null),
    [modelSearch, setModelSearch] = useState(""),
    [modelLoad, setModelLoad] = useState<LoadState>("loading"),
    [modelRetry, setModelRetry] = useState(0),
    [currentModel, setCurrentModel] = useState(""),
    [modelBusy, setModelBusy] = useState(false),
    [options, setOptions] = useState<ModelChoice[]>([]);
  const playbackTrace = useRef<number | null>(null);
  const origin = appManager.getConfiguredOrigin();
  useEffect(() => {
    taskStore.activate(origin);
  }, [origin, endpointEpoch]);
  const tasks = useSyncExternalStore(
    taskStore.subscribe,
    () => taskStore.get(origin, id),
    () => taskStore.get(origin, id),
  );
  const [taskOpen, setTaskOpen] = useState(false),
    [taskRefreshing, setTaskRefreshing] = useState(false),
    [taskError, setTaskError] = useState<string | null>(null);
  const [taskResult, setTaskResult] = useState<{
    id: string;
    text: string;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const taskRequests = useRef(new TaskRequestFences()),
    taskRefreshRequest = useRef(taskRequests.current.refresh),
    taskResultRequest = useRef(taskRequests.current.result);
  const taskCurrent = () =>
    appManager.getEndpointEpoch() === endpointEpoch &&
    appManager.getConfiguredOrigin() === origin &&
    appManager.getState().activeSessionId === id;
  const refreshTasks = () => {
    if (!taskCurrent()) return;
    const token = taskRefreshRequest.current.begin();
    setTaskRefreshing(true);
    setTaskError(null);
    void taskStore
      .refresh(origin, id, endpointEpoch)
      .catch(() => {
        if (taskCurrent() && taskRefreshRequest.current.valid(token))
          setTaskError("Could not refresh tasks. Check the connection and try again.");
      })
      .finally(() => {
        if (taskCurrent() && taskRefreshRequest.current.valid(token)) setTaskRefreshing(false);
      });
  };
  const selectTask = (child: string) => {
    if (!taskCurrent()) return;
    const token = taskResultRequest.current.begin();
    setTaskResult({ id: child, text: "", loading: true, error: null });
    void appManager
      .request<{ available?: boolean; rows?: unknown[] }>("session.transcript", {
        session_id: id,
        subagent_id: child,
        order: "latest",
        limit: 50,
      })
      .then((result) => {
        if (!taskCurrent() || !taskResultRequest.current.valid(token)) return;
        setTaskResult({
          id: child,
          text:
            result.available === true && Array.isArray(result.rows)
              ? result.rows
                  .map((row) => text(obj(row).text ?? obj(row).content))
                  .filter(Boolean)
                  .join("\n\n")
              : "",
          loading: false,
          error: result.available === true ? null : "Transcript is unavailable.",
        });
      })
      .catch(() => {
        if (taskCurrent() && taskResultRequest.current.valid(token))
          setTaskResult({
            id: child,
            text: "",
            loading: false,
            error: "Could not load this transcript.",
          });
      });
  };
  const interruptTask = (child: string) => {
    if (!taskCurrent()) return;
    setTaskError(null);
    void taskStore.interrupt(origin, id, child, endpointEpoch).catch(() => {
      if (taskCurrent()) setTaskError("Could not request stop. Refresh to check the task.");
    });
  };
  useEffect(() => {
    taskRefreshRequest.current.invalidate();
    taskResultRequest.current.invalidate();
    setTaskOpen(false);
    setTaskRefreshing(false);
    setTaskError(null);
    setTaskResult(null);
  }, [origin, id, endpointEpoch]);
  const speechOwner = useMemo(
    () =>
      new SpeechOwner(
        new VoicePlayback(
          nativeVoicePlayback(
            (text, signal) => {
              // Only the first section's request and readiness are kept per trace.
              const trace = playbackTrace.current;
              conversationDiagnostics.mark(trace, "tts_request_start");
              return appManager.speakAudio(text, signal, endpointEpoch).then((audio) => {
                conversationDiagnostics.mark(trace, "tts_ready");
                return audio;
              });
            },
            () =>
              (AppState.currentState === "active" ||
                (getBackgroundAudio() && !voiceLease.current)) &&
              appManager.getEndpointEpoch() === endpointEpoch &&
              appManager.getNavigationRevision() === navigationRevision &&
              appManager.getConfiguredOrigin() === origin &&
              appManager.getState().activeSessionId === id,
            () => conversationDiagnostics.mark(playbackTrace.current, "playback_start"),
            () => getBackgroundAudio() && !voiceLease.current,
          ),
        ),
      ),
    [id, endpointEpoch, origin, navigationRevision],
  );
  const typedLease = useRef<SpeechLease | null>(null),
    voiceLease = useRef<SpeechLease | null>(null);
  const speechWatches = useRef(new Set<() => void>());
  useEffect(
    () => () => {
      for (const close of speechWatches.current) close();
      speechWatches.current.clear();
      speechOwner.dispose();
      typedLease.current = null;
      voiceLease.current = null;
    },
    [speechOwner],
  );
  useEffect(() => {
    const stop = () => {
      for (const close of speechWatches.current) close();
      typedLease.current?.release();
      typedLease.current = null;
    };
    const lifecycle = AppState.addEventListener("change", (next) => {
      if (next !== "active" && !getBackgroundAudio()) stop();
    });
    const unsubscribeBackground = subscribeBackgroundAudio(() => {
      if (!getBackgroundAudio() && AppState.currentState !== "active") stop();
    });
    const unsubscribe = appManager.subscribe(() => {
      if (
        appManager.getEndpointEpoch() !== endpointEpoch ||
        appManager.getConfiguredOrigin() !== origin ||
        appManager.getState().activeSessionId !== id
      )
        stop();
    });
    return () => {
      lifecycle.remove();
      unsubscribeBackground();
      unsubscribe();
    };
  }, [id, endpointEpoch, origin]);
  useEffect(
    () =>
      subscribeSpeakReplies(() => {
        if (getSpeakReplies() === false) {
          for (const close of speechWatches.current) close();
          typedLease.current?.release();
          typedLease.current = null;
        }
      }),
    [speechOwner],
  );
  const openVoice = useCallback(
    (reply?: string) => {
      for (const close of speechWatches.current) close();
      typedLease.current?.release();
      typedLease.current = null;
      voiceLease.current?.release();
      const lease = speechOwner.acquire();
      voiceLease.current = lease;
      setVoiceImages({ owner: lease, images: [] });
      setVoice({
        reply,
        lease,
        sessionId: id,
        origin,
        epoch: endpointEpoch,
        revision: navigationRevision,
        owner: speechOwner,
      });
    },
    [id, origin, endpointEpoch, navigationRevision, speechOwner],
  );
  const closeVoice = (lease: SpeechLease) => {
    lease.release();
    if (voiceLease.current === lease) {
      voiceLease.current = null;
      setVoice((current) => (current?.lease === lease ? null : current));
    }
  };
  function watchTypedSend(targetId = id) {
    if (getSpeakReplies() !== true) return null;
    const valid = () =>
      getSpeakReplies() === true &&
      !voiceLease.current &&
      (AppState.currentState === "active" || getBackgroundAudio()) &&
      appManager.getEndpointEpoch() === endpointEpoch &&
      appManager.getConfiguredOrigin() === origin &&
      appManager.getState().activeSessionId === targetId;
    let unsubEvent = () => {},
      unsubState = () => {},
      timer: ReturnType<typeof setTimeout> | undefined,
      closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      watcher.close();
      unsubEvent();
      unsubState();
      if (timer) clearTimeout(timer);
      speechWatches.current.delete(close);
    };
    const watcher = new TypedSpeechWatcher(
      targetId,
      (submission) =>
        appManager
          .getState()
          .chats[targetId]?.localMessages.find((x) => x.submission_id === submission)?.admission_id,
      valid,
      (text) => {
        close();
        if (!valid()) return;
        const parts = speechParts(speechText(text));
        if (!parts.length) return;
        playbackTrace.current = null;
        const lease = speechOwner.acquire();
        typedLease.current = lease;
        void lease.play(parts, new AbortController().signal).catch(() => {});
      },
    );
    unsubEvent = appManager.subscribeVoiceEvents(watcher.event);
    unsubState = appManager.subscribe(watcher.refresh);
    speechWatches.current.add(close);
    if (speechWatches.current.size > 100) speechWatches.current.values().next().value?.();
    timer = setTimeout(close, 120000);
    return { bind: watcher.bind, close };
  }
  const [actionTarget, setActionTarget] = useState<MessageActionTarget | null>(null);
  const [findOpen, setFindOpen] = useState(false),
    [findQuery, setFindQuery] = useState(""),
    [findKey, setFindKey] = useState<string | null>(null),
    [findError, setFindError] = useState("");
  const list = useRef<FlatList>(null);
  const follow = useMemo(
    () =>
      new FollowLatest(
        (callback) => requestAnimationFrame(callback),
        (handle) => cancelAnimationFrame(handle),
        () => list.current?.scrollToEnd({ animated: false }),
      ),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Each chat follows its own newest message.
    [id, endpointEpoch],
  );
  useEffect(() => {
    setBottom(true);
    return () => follow.dispose();
  }, [follow]);
  const newVoiceFlights = useRef(new VoiceCreateFlights());
  const modeConfirmation = useRef(new ModeConfirmationOwner());
  const reasoningBusy = useRef(false);
  const settingsScope = useRef(0);
  useChatReset(id, endpointEpoch, navigationRevision, () => {
    setVoiceImages(null);
    modeConfirmation.current.reset();
    reasoningBusy.current = false;
    setModelBusy(false);
    setShowSavedText(false);
    setBottom(true);
    setVoice(null);
    closeSettings();
    setChangesOpen(false);
    setDeliveriesOpen(false);
    setContextOpen(false);
    setActionTarget(null);
    setFindOpen(false);
    setFindQuery("");
    setFindKey(null);
    setFindError("");
  });
  useEffect(() => {
    const check = () => {
      if (
        appManager.getNavigationRevision() === navigationRevision &&
        consumeVoiceEntry(endpointEpoch, origin, id, navigationRevision)
      )
        openVoice();
    };
    const unsub = subscribeVoiceEntry(check);
    check();
    return unsub;
  }, [id, endpointEpoch, origin, navigationRevision, openVoice]);
  useEffect(() => {
    if (!settings || isProvisionalSessionId(id)) return;
    let live = true;
    setModelLoad("loading");
    setOptions([]);
    setModel(null);
    setCurrentModel("");
    void Promise.all([
      appManager.modelOptions(id),
      appManager.modelOptions().catch(() => appManager.getNewChatModelCatalogue()),
    ])
      .then(([result, gatewayDefault]) => {
        if (
          !live ||
          appManager.getEndpointEpoch() !== endpointEpoch ||
          appManager.getState().activeSessionId !== id
        )
          return;
        const values = mobileModelChoices(result, gatewayDefault),
          info = result as { model?: unknown; provider?: unknown };
        setOptions(values);
        const infoProvider = typeof info.provider === "string" ? info.provider : "";
        const current =
          values.find(
            (value) =>
              !value.disabled && value.model === info.model && value.provider === infoProvider,
          ) ?? null;
        setModel(current);
        setCurrentModel(
          typeof info.model === "string"
            ? `${info.model}${typeof info.provider === "string" ? ` · ${info.provider}` : ""}`
            : row?.model || "Gateway default",
        );
        setModelLoad("ready");
      })
      .catch(() => {
        if (
          live &&
          appManager.getEndpointEpoch() === endpointEpoch &&
          appManager.getState().activeSessionId === id
        )
          setModelLoad("error");
      });
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- The model of the row is a fallback only.
  }, [settings, id, endpointEpoch, modelRetry]);
  function closeSettings() {
    settingsScope.current++;
    modeConfirmation.current.invalidate();
    setSettings(false);
  }
  function openSettings() {
    settingsScope.current++;
    setModelSearch("");
    setTitle(row?.title ?? "");
    setSettings(true);
  }
  function assertEndpoint() {
    appManager.assertEndpointEpoch(endpointEpoch);
  }
  // A new chat can get its real ID while an image uploads. It is still the same chat.
  const isShown = () => appManager.getState().activeSessionId === appManager.currentSessionId(id);
  function assertAttachmentScope() {
    assertEndpoint();
    if (appManager.getNavigationRevision() !== navigationRevision || !isShown())
      throw new Error("Chat changed. Select the image again in the current chat.");
  }
  async function attach(camera: boolean) {
    try {
      assertAttachmentScope();
    } catch {
      return [];
    }
    if (attachments.length >= 10) {
      Alert.alert("Attachment limit", "A prompt can include up to 10 images.");
      return [];
    }
    // Android's photo picker needs no permission: it gives the app only what the owner picks.
    if (camera) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      try {
        assertAttachmentScope();
      } catch {
        return [];
      }
      if (!permission.granted) {
        Alert.alert("Permission needed", "Allow access to the camera to take a photo.");
        return [];
      }
    }
    // Avoid loading up to 10 full-resolution base64 strings into JS heap at once;
    // decode/convert each image sequentially inside the upload loop.
    const result = camera
      ? await ImagePicker.launchCameraAsync({
          mediaTypes: ["images"],
          base64: false,
        })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          base64: false,
          allowsMultipleSelection: true,
          selectionLimit: 10 - attachments.length,
        });
    try {
      assertAttachmentScope();
    } catch {
      return [];
    }
    if (result.canceled) return [];
    const upload = startUpload(visit);
    try {
      const added: Attachment[] = [];
      for (const asset of result.assets.slice(0, 10 - attachments.length)) {
        if (asset.fileSize && asset.fileSize > 25 * 1024 * 1024)
          throw new Error("Image exceeds 25 MiB.");
        let uri = asset.uri,
          base64 = asset.base64,
          mime = asset.mimeType ?? "image/jpeg";
        if (/hei[cf]/i.test(mime) || /\.hei[cf]$/i.test(uri) || !base64) {
          const converted = await ImageManipulator.manipulateAsync(uri, [], {
            compress: 0.9,
            format: ImageManipulator.SaveFormat.JPEG,
            base64: true,
          });
          assertAttachmentScope();
          if (upload.signal.aborted) return [];
          uri = converted.uri;
          base64 = converted.base64;
          mime = "image/jpeg";
        }
        if (!base64 || base64.length * 0.75 > 25 * 1024 * 1024)
          throw new Error("Image could not be read or exceeds 25 MiB.");
        assertAttachmentScope();
        const uploaded = await appManager.uploadImage(
          `data:${mime};base64,${base64}`,
          asset.fileName ?? "image.jpg",
          upload.signal,
        );
        assertAttachmentScope();
        if (upload.signal.aborted) return [];
        added.push({ uri, path: uploaded.path, mime: uploaded.mime });
      }
      setAttachments((old) => [...old, ...added]);
      return added;
    } catch (e) {
      if (upload.signal.aborted || appManager.getEndpointEpoch() !== endpointEpoch) return [];
      if (isShown()) showError("Image upload failed", e);
      else
        Alert.alert(
          "The images were not added",
          `You left ${displayedTitle || "the chat"} before they were on the PC. Add them there again.`,
        );
      return [];
    } finally {
      upload.end();
    }
  }
  /** A file goes to the PC at once, and the message only names it. */
  async function attachFile() {
    const file = await pickFile();
    if (!file) return;
    try {
      const inScope = () => {
        try {
          assertAttachmentScope();
          return true;
        } catch {
          return false;
        }
      };
      if (!inScope()) return;
      const agreed = await new Promise<boolean>((resolve) =>
        Alert.alert(
          "Copy this file to the PC?",
          `${file.name} (${sizeText(file.size)})\n\nHermes keeps the copy. It reads the file when you send your message.`,
          [
            { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
            { text: "Copy", onPress: () => resolve(true) },
          ],
        ),
      );
      if (!agreed || !inScope()) return;
      const upload = startUpload(visit);
      try {
        const reference = await appManager.attachFile(id, file, upload.signal);
        if (upload.signal.aborted) return;
        // It belongs to this chat, also if another one is open by now.
        const owner = appManager.currentSessionId(id);
        appManager.setDraft(owner, withFiles(appManager.captureDraft(owner).text, [reference]));
      } catch (e) {
        if (upload.signal.aborted || appManager.getEndpointEpoch() !== endpointEpoch) return;
        // The owner can be in another chat by now, and would wait for the file in vain.
        const where = isShown()
          ? ""
          : `${file.name} is not in ${displayedTitle || "the other chat"}.\n\n`;
        Alert.alert("Could not attach the file", where + describeError(e));
      } finally {
        upload.end();
      }
    } finally {
      file.remove();
    }
  }
  const historyItems = useMemo(
    () =>
      (chat?.messages ?? [])
        .filter((value) => showHistoryMessage(value, showActivity))
        .map((value) => ({
          key:
            historyRowKey(value) ??
            `m:${obj(value).turn_id ?? obj(value).message_id ?? objectKey(value)}`,
          kind: "message",
          value,
        })),
    [chat?.messages, showActivity],
  );
  const localItems = useMemo(
    () =>
      (chat?.localMessages ?? [])
        .filter(
          (message) =>
            message.status !== "completed" &&
            !sessionOutbox.some(
              (item) => item.submission_id === message.submission_id && item.error,
            ),
        )
        .map((value) => ({
          key: `local-${value.submission_id}`,
          kind: "local",
          value,
        })),
    [chat?.localMessages, sessionOutbox],
  );
  const shownActivity = useMemo(() => {
    const rows = activityRows(showActivity);
    return (s: StoreState) => rows(s.chats[id]?.blocks);
  }, [id, showActivity]);
  const activityItems = useAppStore(shownActivity);
  const items = useMemo<(TimelineItem | ActivityRow)[]>(
    () => [
      ...historyItems,
      ...localItems,
      ...(chat?.streaming ? [STREAMING_ITEM] : []),
      ...activityItems,
      ...(chat?.prompts ?? []).map((value, i) => ({
        key: `p:${obj(value).prompt_id ?? i}`,
        kind: "prompt",
        value,
      })),
    ],
    [historyItems, localItems, activityItems, chat?.streaming, chat?.prompts],
  );
  const shouldIndexMessages = findOpen && !!findQuery.trim();
  const searchedLiveText = useAppStore((s) =>
    shouldIndexMessages ? (s.chats[id]?.liveText ?? "") : "",
  );
  const historySearchText = useMemo(
    () =>
      new Map(
        shouldIndexMessages
          ? historyItems.map(
              (item) => [item.key, historyImages(obj(item.value), showActivity).text] as const,
            )
          : [],
      ),
    [historyItems, showActivity, shouldIndexMessages],
  );
  const loadedSearchRows = useMemo(
    () =>
      !shouldIndexMessages
        ? []
        : items.flatMap((item, index) => {
            if (item.kind === "local")
              return [{ key: item.key, index, text: String(obj(item.value).text ?? "") }];
            if (item === STREAMING_ITEM)
              return [{ key: item.key, index, text: extractImages(searchedLiveText).text }];
            if (item.kind !== "message") return [];
            return [
              {
                key: item.key,
                index,
                text:
                  historySearchText.get(item.key) ??
                  historyImages(obj(item.value), showActivity).text,
              },
            ];
          }),
    [items, showActivity, shouldIndexMessages, historySearchText, searchedLiveText],
  );
  const matches = useMemo(
    () => findLoadedMessages(loadedSearchRows, findQuery),
    [loadedSearchRows, findQuery],
  );
  const selectedMatch = matches.findIndex((match) => match.key === findKey);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const findOpenRef = useRef(findOpen);
  findOpenRef.current = findOpen;
  const scrollToRow = useCallback((to: Parameters<FlatList["scrollToIndex"]>[0]) => {
    try {
      list.current?.scrollToIndex(to);
      return true;
    } catch {
      return false;
    }
  }, []);
  const findJump = useMemo(
    () =>
      new FindJump({
        toMessage: (key, animated) => {
          const index = itemsRef.current.findIndex((item) => item.key === key);
          return index >= 0 && scrollToRow({ index, animated, viewPosition: 0.25 });
        },
        toRow: (index) => scrollToRow({ index, animated: false }),
        failed: () => setFindError("Scroll closer to the result, then try again."),
      }),
    [scrollToRow],
  );
  useEffect(() => () => findJump.cancel(), [findJump, id, endpointEpoch, navigationRevision]);
  const closeFind = () => {
    findJump.cancel();
    findOpenRef.current = false;
    setFindOpen(false);
    setFindQuery("");
    setFindKey(null);
    setFindError("");
    follow.position(bottom);
  };
  useBack(findOpen, closeFind);
  const isCurrentChat = useCallback(
    () =>
      appManager.getEndpointEpoch() === endpointEpoch &&
      appManager.getNavigationRevision() === navigationRevision &&
      appManager.getState().activeSessionId === id,
    [id, endpointEpoch, navigationRevision],
  );
  const moveFind = (direction: 1 | -1) => {
    const key = nextMatchKey(matches, findKey, direction);
    if (!key || !isCurrentChat()) return;
    setFindKey(key);
    setFindError("");
    follow.dragStart();
    follow.dragEnd(false);
    findJump.start(key);
  };
  const onActions = useCallback(
    (target: MessageActionTarget) => {
      if (isCurrentChat()) setActionTarget(target);
    },
    [isCurrentChat],
  );
  const onQuote = useCallback(
    (content: string, start: number, end: number) => {
      if (!isCurrentChat()) return;
      const { drafts, queuedDrafts } = appManager.getState();
      const edited = queuedDrafts[id];
      const next = appendQuote(edited?.text ?? drafts[id] ?? "", content, start, end);
      if (next === null) return;
      if (edited) appManager.editQueuedDraft(id, next);
      else appManager.setDraft(id, next);
    },
    [id, isCurrentChat],
  );
  useStillAnswers(id, chat?.prompts, chat?.btwReplies);
  const [answeredIn, setAnsweredIn] = useState<string | null>(null);
  const onAnswered = useCallback(() => {
    if (!isCurrentChat()) return;
    setAnsweredIn(id);
    void fleetStore.refresh(endpointEpoch);
  }, [isCurrentChat, id, endpointEpoch]);
  // Nothing that is under way or waits can be left behind the message that goes.
  const settled =
    !!chat &&
    state.connection === "ready" &&
    !chat.running &&
    !chat.pending.length &&
    !chat.prompts.length &&
    !chat.sessionUnavailable &&
    !chat.localRecovery &&
    !sessionOutbox.length;
  const lastTurn = useMemo(
    () => (settled ? lastOwnTurn(chat!.messages) : null),
    [settled, chat?.messages],
  );
  const takeBack = async (turn: OwnTurn, again: boolean, command?: string) => {
    const watch = again ? watchTypedSend() : null;
    try {
      const submission = await appManager.undoLastTurn(id, turn, { again, command });
      if (submission) watch?.bind(submission);
      else watch?.close();
    } catch (error) {
      watch?.close();
      throw error;
    }
    if (!isCurrentChat()) return;
    findJump.cancel();
    follow.jump();
  };
  const showDeliveries = useCallback(() => setDeliveriesOpen(true), []);
  const renderTimelineItem = useCallback(
    ({ item }: { item: TimelineItem | ActivityRow }) => {
      conversationDiagnostics.countRender("timeline_item");
      if ("index" in item) return <ActivityItem index={item.index} sessionId={id} />;
      const row =
        item === STREAMING_ITEM ? (
          <StreamingMessage
            sessionId={id}
            onActions={onActions}
            searchQuery={findOpen ? findQuery : ""}
            focused={findOpen && !!findQuery.trim() && item.key === findKey}
          />
        ) : item.kind === "message" ? (
          <Message
            value={item.value}
            sessionId={id}
            showActivity={showActivity}
            onReadReply={openVoice}
            onActions={onActions}
            searchQuery={findOpen ? findQuery : ""}
            focused={findOpen && !!findQuery.trim() && item.key === findKey}
          />
        ) : item.kind === "local" ? (
          <LocalMessage
            value={item.value}
            sessionId={id}
            onActions={onActions}
            onStatus={showDeliveries}
            searchQuery={findOpen ? findQuery : ""}
            focused={findOpen && !!findQuery.trim() && item.key === findKey}
          />
        ) : (
          <Prompt
            value={item.value}
            id={id}
            endpointEpoch={endpointEpoch}
            onAnswered={onAnswered}
          />
        );
      // One row that cannot be drawn must not take the whole chat with it.
      return (
        <ErrorBoundary name="Message" fallback={unreadableRow(item.kind)} resetKey={item.value}>
          {row}
        </ErrorBoundary>
      );
    },
    [
      id,
      endpointEpoch,
      showActivity,
      openVoice,
      onActions,
      showDeliveries,
      onAnswered,
      findOpen,
      findQuery,
      findKey,
    ],
  );
  const onListSize = useCallback(() => {
    if (!findOpenRef.current) follow.changed();
  }, [follow]);
  const onListScroll = useCallback(
    (event: any) => {
      const near = isNearBottom(event.nativeEvent);
      if (!findOpenRef.current) follow.position(near);
      setBottom(near);
    },
    [follow],
  );
  const canLoadOlder =
    Boolean(chat?.cursor || chat?.transcriptIncomplete || chat?.transcriptSyncError) &&
    !chat?.sessionUnavailable &&
    !chat?.localRecovery &&
    state.connection === "ready";
  const historyStatusText = chat?.transcriptSyncError
    ? chat.transcriptSyncError
    : chat?.transcriptIncomplete
      ? "Earlier history could not be confirmed automatically."
      : null;
  const historyHeader = useMemo(() => {
    if (!canLoadOlder && !chat?.partialUnavailable && !historyStatusText) return undefined;
    return (
      <View testID="history-header" style={{ gap: 8 }}>
        {canLoadOlder && (
          <Button
            label={chat?.transcriptSyncError ? "Retry" : "Load earlier"}
            secondary
            onPress={() => {
              try {
                appManager.assertEndpointEpoch(endpointEpoch);
                follow.prependStart();
                void appManager
                  .loadOlder(id)
                  .catch((e: unknown) => {
                    if (isCurrentChat()) showError("Could not load history", e);
                  })
                  .finally(() => requestAnimationFrame(() => follow.prependEnd()));
              } catch (e) {
                if (isCurrentChat()) showError("Could not load history", e);
              }
            }}
          />
        )}
        {!!historyStatusText && (
          <Text style={chat?.transcriptSyncError ? { color: colors.warning } : ui.muted}>
            {historyStatusText}
          </Text>
        )}
        {chat?.partialUnavailable && (
          <Text style={{ color: colors.warning }}>
            Some live text is unavailable after reconnecting.
          </Text>
        )}
      </View>
    );
  }, [
    id,
    canLoadOlder,
    historyStatusText,
    chat?.transcriptSyncError,
    chat?.partialUnavailable,
    endpointEpoch,
    follow,
    isCurrentChat,
  ]);
  const timelineFooter = useMemo(() => {
    if (!chat?.reviewSummaries?.length) return undefined;
    return (
      <ReviewSummaryCard
        reviewSummaries={chat.reviewSummaries}
        onDismiss={(reviewId) => appManager.dismissReviewSummary(id, reviewId)}
      />
    );
  }, [id, chat?.reviewSummaries]);
  // The screen draws again for much that does not concern the messages, such as progress and tasks.
  const timeline = useMemo(
    () => (
      <FlatList
        key={`${endpointEpoch}:${id}`}
        ref={list}
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        onScrollBeginDrag={() => {
          findJump.cancel();
          follow.dragStart();
          setBottom(false);
        }}
        onScrollEndDrag={(event) => {
          const near = isNearBottom(event.nativeEvent);
          setBottom(near);
          follow.dragEnd(findOpenRef.current ? false : near);
        }}
        onMomentumScrollBegin={() => follow.momentumStart()}
        onMomentumScrollEnd={(event) => {
          const near = isNearBottom(event.nativeEvent);
          setBottom(near);
          follow.momentumEnd(findOpenRef.current ? false : near);
        }}
        onScrollToIndexFailed={(info) => findJump.missed(info)}
        data={items}
        keyExtractor={timelineKey}
        contentContainerStyle={timelineStyle}
        ItemSeparatorComponent={TimelineSeparator}
        keyboardShouldPersistTaps="handled"
        onLayout={onListSize}
        onContentSizeChange={onListSize}
        onScroll={onListScroll}
        scrollEventThrottle={100}
        ListHeaderComponent={historyHeader}
        ListHeaderComponentStyle={items.length ? timelineHeaderStyle : undefined}
        ListFooterComponent={timelineFooter}
        ListFooterComponentStyle={timelineFooter ? timelineFooterStyle : undefined}
        renderItem={renderTimelineItem}
      />
    ),
    [
      id,
      endpointEpoch,
      items,
      follow,
      findJump,
      onListSize,
      onListScroll,
      historyHeader,
      timelineFooter,
      renderTimelineItem,
    ],
  );
  async function changeModel(
    payload: { model: string; provider?: string },
    confirm?: string,
  ): Promise<void> {
    const scope = settingsScope.current;
    assertAttachmentScope();
    const result: any = await appManager.mutate(id, "model", {
      ...payload,
      ...(confirm ? { confirm } : {}),
    });
    assertAttachmentScope();
    if (settingsScope.current !== scope) return;
    if (result?.status === "confirmation_required" && typeof result.confirm === "string") {
      const ticket = modeConfirmation.current.issue();
      const reason = typeof result.confirm_message === "string" ? result.confirm_message : "";
      Alert.alert("Confirm model change", reason || "Apply this model?", [
        {
          text: "Cancel",
          style: "cancel",
          onPress: () => {
            modeConfirmation.current.consume(ticket);
          },
        },
        {
          text: "Confirm",
          onPress: () => {
            if (!modeConfirmation.current.consume(ticket)) return;
            if (
              settingsScope.current !== scope ||
              appManager.getEndpointEpoch() !== endpointEpoch ||
              appManager.getState().activeSessionId !== id ||
              reasoningBusy.current
            )
              return;
            const flight = modeConfirmation.current.begin();
            if (!flight) return;
            setModelBusy(true);
            void changeModel(payload, result.confirm)
              .catch((error: unknown) => {
                if (
                  settingsScope.current === scope &&
                  appManager.getEndpointEpoch() === endpointEpoch &&
                  appManager.getState().activeSessionId === id
                )
                  showError("Could not change model", error);
              })
              .finally(() => {
                if (modeConfirmation.current.finish(flight)) setModelBusy(false);
              });
          },
        },
      ]);
    } else {
      closeSettings();
      if (result?.status === "deferred")
        Alert.alert("Model change queued", "The model will change on the next turn.");
    }
  }
  async function applyConversationMode(mode: ConversationMode, confirm?: string): Promise<void> {
    const scope = settingsScope.current;
    assertAttachmentScope();
    if (modelLoad !== "ready" || !modeAvailable(mode, options))
      throw new Error("This mode is unavailable.");
    const result = await appManager.setConversationMode(id, {
      model: mode.model,
      provider: mode.provider,
      reasoning: mode.reasoning,
      ...(confirm ? { confirm } : {}),
    });
    assertAttachmentScope();
    if (settingsScope.current !== scope) return;
    if (result?.status === "confirmation_required") {
      if (typeof result.confirm !== "string") throw new Error("Model confirmation unavailable.");
      const ticket = modeConfirmation.current.issue();
      Alert.alert(
        "Confirm mode change",
        typeof result.confirm_message === "string" ? result.confirm_message : "Apply this mode?",
        [
          {
            text: "Cancel",
            style: "cancel",
            onPress: () => {
              modeConfirmation.current.consume(ticket);
            },
          },
          {
            text: "Confirm",
            onPress: () => {
              if (!modeConfirmation.current.consume(ticket)) return;
              if (
                settingsScope.current !== scope ||
                appManager.getEndpointEpoch() !== endpointEpoch ||
                appManager.getState().activeSessionId !== id ||
                reasoningBusy.current
              )
                return;
              const flight = modeConfirmation.current.begin();
              if (!flight) return;
              setModelBusy(true);
              void applyConversationMode(mode, result.confirm as string)
                .catch((error: unknown) => {
                  if (
                    settingsScope.current === scope &&
                    appManager.getEndpointEpoch() === endpointEpoch &&
                    appManager.getState().activeSessionId === id
                  )
                    showError("Could not change mode", error);
                })
                .finally(() => {
                  if (modeConfirmation.current.finish(flight)) setModelBusy(false);
                });
            },
          },
        ],
      );
    } else if (result?.status === "deferred")
      Alert.alert("Mode change queued", `${mode.label} will apply after the current turn.`);
  }
  const usageSummary = chat?.usage ? formatUsage(chat.usage) : "";
  const subtitle = [
    archivedTitle !== undefined && "Archived",
    currentConversationMode(chat?.snapshot?.info),
    row?.model || chat?.createOptions?.model || "Default model",
    state.pendingTitle !== undefined && "Saving title…",
    chat?.running && state.connection === "ready" && "Running",
  ]
    .filter(Boolean)
    .join(" · ");
  const copyDraft = () => void Clipboard.setStringAsync(appManager.getState().drafts[id] ?? "");
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior="padding"
      keyboardVerticalOffset={safeAreaKeyboardOffset(insets.top)}
    >
      <View
        style={{
          paddingHorizontal: 12,
          paddingTop: 10,
          // The buttons below the title are taller than they look.
          paddingBottom: isProvisionalSessionId(id) ? 10 : 4,
          gap: 2,
        }}
      >
        <View style={ui.row}>
          <Pressable
            accessibilityLabel="Back to chats"
            accessibilityRole="button"
            onPress={() => appManager.goHome()}
            hitSlop={6}
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              backgroundColor: colors.surface,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name="chevron-back" size={24} color={colors.accent} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Chat settings for ${displayedTitle || "Chat"}, ${subtitle}`}
            onPress={openSettings}
            onLongPress={() => mobileTelemetry.requestFrictionSheet("chat")}
            style={{ flex: 1, minHeight: 48, justifyContent: "center" }}
          >
            <Text numberOfLines={1} style={[ui.text, { fontWeight: "700", fontSize: 18 }]}>
              {displayedTitle || "Chat"}
            </Text>
            <Text numberOfLines={1} style={ui.muted}>
              {subtitle} ▾
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Find in chat"
            onPress={() => {
              findJump.cancel();
              findOpenRef.current = true;
              follow.dragStart();
              follow.dragEnd(false);
              setFindOpen(true);
            }}
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.surface,
            }}
          >
            <Ionicons name="search" size={21} color={colors.accent} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Background tasks, ${tasks.length} observed`}
            onPress={() => {
              setTaskOpen(true);
              refreshTasks();
            }}
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.surface,
            }}
          >
            <Ionicons name="layers-outline" size={20} color={colors.accent} />
            {tasks.length > 0 && (
              <Text style={{ color: colors.accent, fontSize: 10 }}>{tasks.length}</Text>
            )}
          </Pressable>
        </View>
        {!isProvisionalSessionId(id) && (
          <ChatTools
            usage={usageSummary}
            onChanges={() => setChangesOpen(true)}
            onContext={() => setContextOpen(true)}
          />
        )}
      </View>
      {findOpen && (
        <View style={{ paddingHorizontal: 12, paddingBottom: 8, gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <TextInput
              autoFocus
              accessibilityLabel="Find in loaded messages"
              value={findQuery}
              maxLength={120}
              onChangeText={(value) => {
                findJump.cancel();
                setFindQuery(value);
                setFindKey(null);
                setFindError("");
              }}
              placeholder="Find in chat"
              placeholderTextColor={colors.muted}
              style={[ui.input, { flex: 1, minWidth: 0 }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous search result"
              disabled={!matches.length}
              onPress={() => moveFind(-1)}
              style={{
                width: 48,
                height: 48,
                alignItems: "center",
                justifyContent: "center",
                opacity: matches.length ? 1 : 0.4,
              }}
            >
              <Ionicons name="chevron-up" size={23} color={colors.accent} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next search result"
              disabled={!matches.length}
              onPress={() => moveFind(1)}
              style={{
                width: 48,
                height: 48,
                alignItems: "center",
                justifyContent: "center",
                opacity: matches.length ? 1 : 0.4,
              }}
            >
              <Ionicons name="chevron-down" size={23} color={colors.accent} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close search"
              onPress={closeFind}
              style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
            >
              <Ionicons name="close" size={23} color={colors.muted} />
            </Pressable>
          </View>
          <Text accessibilityLiveRegion="polite" style={[ui.muted, { paddingHorizontal: 4 }]}>
            {findError ||
              (!findQuery.trim()
                ? "Searches messages loaded in this chat."
                : matches.length
                  ? `${selectedMatch >= 0 ? `${selectedMatch + 1} of ` : ""}${matches.length} matching ${matches.length === 1 ? "message" : "messages"} · loaded messages only`
                  : "No matches in loaded messages.")}
          </Text>
        </View>
      )}
      <Notices>
        {!!chat?.prompts.length && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Needs your response. View request"
            onPress={() => {
              findJump.cancel();
              follow.jump();
              setBottom(true);
            }}
            style={{
              backgroundColor: colors.warningSurface,
              minHeight: 48,
              justifyContent: "center",
              paddingHorizontal: 12,
            }}
          >
            <Text style={{ color: colors.warning, textAlign: "center" }}>
              Needs your response · View request ↓
            </Text>
          </Pressable>
        )}
        {answeredIn === id && !chat?.prompts.length && <NextRequest sessionId={id} />}
        {state.error && (
          <Card style={{ borderColor: colors.warning, borderWidth: 1 }}>
            <Text style={{ color: colors.warning }}>{state.error}</Text>
          </Card>
        )}
        {!!chat?.createError && (
          <Card style={{ borderColor: colors.warning, borderWidth: 1 }}>
            <Text accessibilityRole="alert" style={{ color: colors.warning }}>
              Could not start this chat: {chat.createError}
            </Text>
            <Button
              label="Retry starting chat"
              secondary
              disabled={state.connection !== "ready"}
              onPress={() => void appManager.retryCreateSession(id).catch(() => {})}
            />
            {state.unsentText && <Button label="Copy draft" secondary onPress={copyDraft} />}
            <Button
              label="Discard chat"
              secondary
              onPress={() => {
                const discard = () =>
                  void appManager.discardUnstartedChat(id).catch(() => {
                    // The manager shows the storage error.
                  });
                if (!state.unsentText && !attachments.length) return discard();
                Alert.alert("Discard this chat?", "Its unsent text and images are deleted.", [
                  { text: "Keep", style: "cancel" },
                  { text: "Discard", style: "destructive", onPress: discard },
                ]);
              }}
            />
          </Card>
        )}
        {state.historyOpenError && !(chat?.sessionUnavailable || chat?.localRecovery) && (
          <Card style={{ borderColor: colors.warning, borderWidth: 1 }}>
            <Text accessibilityRole="alert" style={{ color: colors.warning }}>
              Could not load this chat’s history.
            </Text>
            <Button
              label="Retry loading history"
              secondary
              disabled={state.connection !== "ready"}
              onPress={() => void appManager.openSession(id).catch(() => {})}
            />
          </Card>
        )}
        {(chat?.sessionUnavailable || chat?.localRecovery) && (
          <Card style={{ borderColor: colors.warning, borderWidth: 1 }}>
            <Text style={{ color: colors.warning }}>
              {chat?.localRecovery
                ? "This work is saved on this phone, but Hermes does not list its chat."
                : "This chat is no longer available on the gateway. Your saved text is kept on this phone."}
            </Text>
            <Button label="Copy draft" secondary onPress={copyDraft} />
          </Card>
        )}
        {!(chat?.sessionUnavailable || chat?.localRecovery || isProvisionalSessionId(id)) &&
          !chat?.snapshot &&
          !chat?.messages.length &&
          state.connection !== "ready" &&
          !connectionGrace && (
            <Card>
              <Text style={ui.muted}>
                This chat's history isn't cached on this phone. Reconnect to Hermes to load it.
              </Text>
            </Card>
          )}
        {(!!chat?.todos?.length || !!chat?.moaStatus || !!chat?.riskAlerts?.length) && (
          <View style={{ paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}>
            <TodoProgressPill todos={chat?.todos} />
            <MoaProgressPill moaStatus={chat?.moaStatus} />
            <RiskAlertBanner
              riskAlerts={chat?.riskAlerts}
              onDismiss={(alertId) => appManager.dismissRiskAlert(id, alertId)}
            />
          </View>
        )}
        <View style={{ paddingHorizontal: 12 }}>
          <DisplayPeekCard
            sessionId={id}
            endpointEpoch={endpointEpoch}
            active={state.connection === "ready" && !isProvisionalSessionId(id)}
          />
        </View>
      </Notices>
      {/* A third of the space at least. The notices on both sides shrink, and the input is capped. */}
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: "34%" }} testID="chat-messages">
        <MessageLinks chatId={id}>{timeline}</MessageLinks>
        {!items.length &&
          (!!chat?.snapshot || !!chat?.creating) &&
          !state.historyOpenError &&
          !chat?.createError && (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: 0,
                right: 0,
                alignItems: "center",
                justifyContent: "center",
                padding: 24,
                gap: 8,
              }}
            >
              <Ionicons name="chatbubble-ellipses-outline" size={32} color={colors.accent} />
              <Text style={[ui.heading, { fontSize: 22, textAlign: "center" }]}>
                What shall we work on?
              </Text>
              <Text style={[ui.muted, { textAlign: "center" }]}>
                Send a message to start the conversation.
              </Text>
            </View>
          )}
        {!bottom && !findOpen && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Jump to latest"
            onPress={() => {
              setBottom(true);
              follow.jump();
            }}
            style={{
              position: "absolute",
              bottom: 12,
              alignSelf: "center",
              minHeight: 48,
              justifyContent: "center",
              paddingHorizontal: 16,
              backgroundColor: colors.raised,
              borderRadius: 24,
            }}
          >
            <Text style={{ color: colors.accent }}>↓ Jump to latest</Text>
          </Pressable>
        )}
      </View>
      <ChatComposer
        id={id}
        endpointEpoch={endpointEpoch}
        navigationRevision={navigationRevision}
        chat={chat}
        connectionGrace={connectionGrace}
        attachments={attachments}
        setAttachments={setAttachments}
        cancelUpload={cancelUpload}
        attach={attach}
        attachFile={attachFile}
        isCurrentChat={isCurrentChat}
        openSettings={openSettings}
        changeModel={changeModel}
        watchTypedSend={watchTypedSend}
        takeBack={takeBack}
        openVoice={() => openVoice()}
        speechOwner={speechOwner}
        typedLease={typedLease}
        onSetup={onSetup}
      />
      <MessageActionSheet
        key={`${endpointEpoch}:${id}:${navigationRevision}`}
        target={actionTarget}
        onClose={() => setActionTarget(null)}
        onQuote={onQuote}
        onRead={openVoice}
        turn={turnOf(lastTurn, actionTarget?.rowId)}
        onTakeBack={takeBack}
        isCurrent={isCurrentChat}
      />
      <TaskTray
        key={`${origin}:${endpointEpoch}:${id}`}
        visible={taskOpen}
        scope={JSON.stringify([origin, endpointEpoch, id])}
        tasks={tasks}
        refreshing={taskRefreshing}
        error={taskError}
        result={taskResult}
        onClose={() => {
          taskRefreshRequest.current.invalidate();
          taskResultRequest.current.invalidate();
          setTaskOpen(false);
          setTaskRefreshing(false);
          setTaskResult(null);
        }}
        onRefresh={refreshTasks}
        onSelect={selectTask}
        onInterrupt={interruptTask}
        onSteer={(child, text) => taskStore.steer(origin, id, child, text, endpointEpoch)}
        onTail={(child) => taskStore.tail(origin, id, child, endpointEpoch)}
      />
      {voice &&
        voice.sessionId === id &&
        voice.origin === origin &&
        voice.epoch === endpointEpoch &&
        voice.revision === navigationRevision &&
        voice.owner === speechOwner && (
          <VoiceSheet
            sessionId={id}
            origin={appManager.getConfiguredOrigin()}
            endpointEpoch={endpointEpoch}
            navigationRevision={navigationRevision}
            title={displayedTitle || "Chat"}
            model={String(obj(chat?.snapshot?.info).model ?? row?.model ?? "Default model")}
            reasoning={String(obj(chat?.snapshot?.info).reasoning_effort ?? "Default reasoning")}
            reply={voice.reply}
            owner={speechOwner}
            lease={voice.lease}
            setPlaybackTrace={(trace) => {
              playbackTrace.current = trace;
            }}
            onNewConversation={async () => {
              if (
                appManager.getEndpointEpoch() !== endpointEpoch ||
                appManager.getConfiguredOrigin() !== origin ||
                appManager.getNavigationRevision() !== navigationRevision ||
                appManager.getState().activeSessionId !== id
              )
                return;
              const scope = JSON.stringify([endpointEpoch, origin, id, navigationRevision]);
              let transaction: VoiceEntryTransaction;
              const flight = newVoiceFlights.current.begin(
                scope,
                () => transaction?.owns() ?? false,
              );
              if (!flight) return;
              transaction = new VoiceEntryTransaction(endpointEpoch, origin, () => ({
                epoch: appManager.getEndpointEpoch(),
                origin: appManager.getConfiguredOrigin(),
                revision: appManager.getNavigationRevision(),
                session: appManager.getState().activeSessionId,
              }));
              let known: string | null = null;
              const valid = () =>
                transaction.owns() && appManager.getState().activeSessionId === id;
              const info = obj(chat?.snapshot?.info);
              try {
                const target = await appManager.createSession(
                  {
                    ...(row?.cwd ? { cwd: row.cwd } : {}),
                    ...(typeof info.model === "string" ? { model: info.model } : {}),
                    ...(typeof info.provider === "string" ? { provider: info.provider } : {}),
                  },
                  {
                    valid,
                    onCreated: (value) => {
                      known = value;
                    },
                    onActivated: transaction.activated,
                  },
                );
                transaction.publish(target);
              } catch {
                const owns = newVoiceFlights.current.current(flight);
                transaction.cancel();
                if (!owns) return;
                if (known) {
                  const target = known;
                  Alert.alert("Chat created", "The new chat could not be opened.", [
                    { text: "Later", style: "cancel" },
                    {
                      text: "Open voice",
                      onPress: () => {
                        if (
                          !transaction.owns() ||
                          ![id, target].includes(appManager.getState().activeSessionId ?? "")
                        )
                          return;
                        const retry = new VoiceEntryTransaction(endpointEpoch, origin, () => ({
                          epoch: appManager.getEndpointEpoch(),
                          origin: appManager.getConfiguredOrigin(),
                          revision: appManager.getNavigationRevision(),
                          session: appManager.getState().activeSessionId,
                        }));
                        void appManager
                          .openSession(target, { valid: retry.owns, onActivated: retry.activated })
                          .then((resolved) => {
                            retry.publish(resolved ?? target);
                          })
                          .catch(() => {
                            const current = retry.owns();
                            retry.cancel();
                            if (current)
                              Alert.alert(
                                "Could not open chat",
                                "Find the created chat in the chat list.",
                              );
                          });
                      },
                    },
                  ]);
                } else {
                  newVoiceFlights.current.markUnknown(flight);
                  Alert.alert(
                    "Creation status unknown",
                    "Review the chat list before starting another conversation. A chat may already have been created.",
                  );
                  void appManager.refreshSessions().catch(() => {});
                }
              } finally {
                newVoiceFlights.current.finish(flight);
              }
            }}
            images={visibleRoomImages(voiceImages, voice.lease, attachments)}
            onAttach={async (camera) => {
              const owner = voice.lease;
              const added = await attach(camera);
              if (added?.length)
                setVoiceImages((old) =>
                  addRoomImages(
                    old,
                    owner,
                    added,
                    voiceLease.current === owner &&
                      appManager.getEndpointEpoch() === endpointEpoch &&
                      appManager.getNavigationRevision() === navigationRevision &&
                      appManager.getState().activeSessionId === id,
                  ),
                );
            }}
            onRemoveImage={(image) => {
              if (
                voiceLease.current !== voice.lease ||
                appManager.getNavigationRevision() !== navigationRevision
              )
                return;
              setVoiceImages((old) =>
                old?.owner === voice.lease
                  ? { ...old, images: old.images.filter((x) => x.path !== image.path) }
                  : old,
              );
              setAttachments((old) => old.filter((x) => x.path !== image.path));
            }}
            onImagesSent={(selected) => {
              if (
                voiceLease.current === voice.lease &&
                appManager.getEndpointEpoch() === endpointEpoch &&
                appManager.getNavigationRevision() === navigationRevision &&
                appManager.getState().activeSessionId === id
              )
                setVoiceImages((old) =>
                  old?.owner === voice.lease
                    ? {
                        ...old,
                        images: old.images.filter(
                          (image) => !selected.some((sent) => sent.path === image.path),
                        ),
                      }
                    : old,
                );
            }}
            onClose={() => closeVoice(voice.lease)}
          />
        )}
      <ChangesSheet
        visible={changesOpen && !isProvisionalSessionId(id)}
        sessionId={id}
        endpointEpoch={endpointEpoch}
        onClose={() => setChangesOpen(false)}
      />
      <ContextXRaySheet
        visible={contextOpen && !isProvisionalSessionId(id)}
        sessionId={id}
        endpointEpoch={endpointEpoch}
        onClose={() => setContextOpen(false)}
      />
      {deliveriesOpen && <DeliverySheet sessionId={id} onClose={() => setDeliveriesOpen(false)} />}
      <Sheet
        visible={settings}
        title="Chat settings"
        onClose={closeSettings}
        closeDisabled={modelBusy}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 22, gap: 12 }}
        >
          {!!chat?.usage && !!formatUsage(chat.usage) && (
            <Text style={ui.muted}>{formatUsage(chat.usage)}</Text>
          )}
          <Button
            label="Delivery history"
            secondary
            onPress={() => {
              closeSettings();
              setDeliveriesOpen(true);
            }}
          />
          {mobileTelemetry.isEnabled() && (
            <Button
              label="Report friction"
              secondary
              onPress={() => {
                closeSettings();
                mobileTelemetry.requestFrictionSheet("chat");
              }}
            />
          )}
          {(chat?.localMessages ?? []).some((message) => message.status === "completed") && (
            <>
              <Button
                label={`${showSavedText ? "Hide" : "Show"} saved sent text`}
                secondary
                onPress={() => setShowSavedText((value) => !value)}
              />
              {showSavedText && (
                <ScrollView style={{ maxHeight: 180 }}>
                  {(chat?.localMessages ?? [])
                    .filter((message) => message.status === "completed")
                    .map((message) => (
                      <LocalMessage key={message.submission_id} value={message} sessionId={id} />
                    ))}
                </ScrollView>
              )}
            </>
          )}
          {(chat?.draftAlternatives ?? []).map((aliasId) => (
            <Card key={aliasId}>
              <Text style={ui.text}>Another saved draft for this chat</Text>
              <Text selectable style={ui.muted}>
                {aliasDrafts[aliasId] ?? ""}
              </Text>
              <Button
                label="Swap with current draft"
                secondary
                onPress={() => {
                  try {
                    assertEndpoint();
                    appManager.swapAliasDraft(id, aliasId);
                  } catch (e) {
                    showError("Could not restore draft", e);
                  }
                }}
              />
              <Button
                label="Copy saved draft"
                secondary
                onPress={() => void Clipboard.setStringAsync(aliasDrafts[aliasId] ?? "")}
              />
            </Card>
          ))}
          <View style={[ui.row, { justifyContent: "space-between" }]}>
            <Text style={[ui.text, { flex: 1 }]}>Show reasoning and tool activity</Text>
            <Switch
              accessibilityLabel="Show reasoning and tool activity"
              style={ui.switch}
              value={showActivity}
              onValueChange={(value) => {
                try {
                  setShowActivity(value);
                } catch (e) {
                  showError("Could not save setting", e);
                }
              }}
            />
          </View>
          <TextInput
            accessibilityLabel="Chat title"
            value={title}
            onChangeText={setTitle}
            placeholder="Title"
            placeholderTextColor={colors.muted}
            style={ui.input}
          />
          <Button
            label="Rename"
            secondary
            disabled={!title.trim() || state.pendingTitle !== undefined}
            onPress={() => {
              if (!title.trim() || state.pendingTitle !== undefined) return;
              closeSettings();
              void appManager.mutate(id, "rename", { title: title.trim() }).catch((error) => {
                if (appManager.getEndpointEpoch() === endpointEpoch)
                  showError("Could not rename chat", error);
              });
            }}
          />
          {!isProvisionalSessionId(id) && (
            <ExportChat key={id} sessionId={id} title={displayedTitle ?? ""} />
          )}
          <Text style={ui.label}>Conversation mode</Text>
          <Text style={ui.muted}>
            Current: {currentConversationMode(chat?.snapshot?.info)}. Modes apply to this shared
            chat.
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {conversationModes.map((mode) => (
              <Button
                key={mode.label}
                secondary
                label={mode.label}
                disabled={modelBusy || modelLoad !== "ready" || !modeAvailable(mode, options)}
                onPress={() => {
                  if (reasoningBusy.current || modeConfirmation.current.busy()) return;
                  modeConfirmation.current.invalidate();
                  const flight = modeConfirmation.current.begin(),
                    scope = settingsScope.current;
                  if (!flight) return;
                  setModelBusy(true);
                  void applyConversationMode(mode)
                    .catch((error: unknown) => {
                      if (
                        settingsScope.current === scope &&
                        appManager.getEndpointEpoch() === endpointEpoch &&
                        appManager.getState().activeSessionId === id
                      )
                        showError("Could not change mode", error);
                    })
                    .finally(() => {
                      if (modeConfirmation.current.finish(flight)) setModelBusy(false);
                    });
                }}
              />
            ))}
          </View>
          <Text style={ui.muted}>
            Unavailable modes need an available model in your existing Codex access. Advanced
            choices remain below.
          </Text>
          <Text style={ui.muted}>Current: {currentModel || row?.model || "Gateway default"}</Text>
          <ModelPicker
            options={options}
            selected={model}
            onSelect={setModel}
            query={modelSearch}
            onQuery={setModelSearch}
            state={modelLoad}
            retry={() => setModelRetry((n) => n + 1)}
            defaultLabel="Current model"
          />
          <Button
            label={modelBusy ? "Changing model…" : "Set model"}
            secondary
            disabled={!model || model.disabled || modelBusy || modelLoad !== "ready"}
            onPress={() => {
              if (
                !model ||
                model.disabled ||
                reasoningBusy.current ||
                modeConfirmation.current.busy()
              )
                return;
              modeConfirmation.current.invalidate();
              const flight = modeConfirmation.current.begin(),
                scope = settingsScope.current;
              if (!flight) return;
              setModelBusy(true);
              void changeModel({
                model: model.model,
                ...(model.provider ? { provider: model.provider } : {}),
              })
                .catch((error: unknown) => {
                  if (
                    settingsScope.current === scope &&
                    appManager.getEndpointEpoch() === endpointEpoch &&
                    appManager.getState().activeSessionId === id
                  )
                    showError("Could not change model", error);
                })
                .finally(() => {
                  if (modeConfirmation.current.finish(flight)) setModelBusy(false);
                });
            }}
          />
          <ReasoningPicker
            key={`${endpointEpoch}:${id}`}
            sessionId={id}
            endpointEpoch={endpointEpoch}
            disabled={modelBusy}
            onBusyChange={(busy) => {
              if (
                appManager.getEndpointEpoch() === endpointEpoch &&
                appManager.getState().activeSessionId === id
              ) {
                reasoningBusy.current = busy;
                if (busy) modeConfirmation.current.invalidate();
                setModelBusy(busy);
              }
            }}
          />
        </ScrollView>
      </Sheet>
    </KeyboardAvoidingView>
  );
}
