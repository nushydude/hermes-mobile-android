import { useEffect, useRef, useState, type ComponentRef, type RefObject } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import { appManager, isProvisionalSessionId, useAppStore } from "../state";
import { useRenderCounter } from "../state/conversationDiagnostics";
import { withPrompt } from "../savedPrompts";
import { colors } from "../theme";
import type { ChatState } from "../types";
import { BtwReplyDrawer } from "./ChatSupervisionBanners";
import { withCommand } from "./commandList";
import { composerActions } from "./composerActions";
import { ComposerMenu, type ComposerPage } from "./ComposerMenu";
import { ConnectionActions } from "./ConnectionActions";
import { MentionBar } from "./MentionBar";
import { mentionTyped, withMention, type Mention, type MentionItem } from "./mentions";
import { MessageInput } from "./MessageInput";
import { unknownPrompts, waitingPrompts } from "./pendingQueue";
import { ModelNoticeCard } from "./ModelNoticeCard";
import { QueuedDraftBar, QueuedMessages, queuedDraftStatus } from "./QueuedMessages";
import { commandText } from "./commandResult";
import { modelPayload, parseSlash } from "./slash";
import { describeBranchError } from "./describeError";
import { lastOwnTurn, type OwnTurn } from "./lastTurn";
import type { SpeechLease, SpeechOwner } from "./speechOwner";
import { chatStatus } from "./status";
import { formatSteerError, getSteerUiState } from "./steerControls";
import { settledTap, singleTap } from "./tapGuard";
import { TypedReplyAudio } from "./TypedReplyAudio";
import { Button, Card, ui } from "./UI";
import { useBack } from "./useBack";
import { UndoBar, type UndoOffer } from "./UndoBar";
import { useChatReset } from "./useChatReset";
import { showError } from "./showError";

export type Attachment = { uri: string; path: string; mime: string };
/** A chat without what changes many times a second in a turn. The rows that show it read it. */
export type ShownChat = Omit<ChatState, "liveText" | "blocks"> & { streaming: boolean };

/**
 * Everything below the messages: status, failed and queued messages, attachments and the text field.
 * It reads the draft itself, so that typing does not render the rest of the chat.
 */
export function ChatComposer({
  id,
  endpointEpoch,
  navigationRevision,
  chat,
  connectionGrace,
  attachments,
  setAttachments,
  cancelUpload,
  attach,
  attachFile,
  isCurrentChat,
  openSettings,
  changeModel,
  watchTypedSend,
  takeBack,
  openVoice,
  speechOwner,
  typedLease,
  onSetup,
}: {
  id: string;
  endpointEpoch: number;
  navigationRevision: number;
  chat: ShownChat | undefined;
  connectionGrace: boolean;
  attachments: Attachment[];
  setAttachments: (value: (current: Attachment[]) => Attachment[]) => void;
  /** Stops the upload of images or a file, or null when none runs. */
  cancelUpload: (() => void) | null;
  attach: (camera: boolean) => Promise<unknown>;
  attachFile: () => Promise<void>;
  isCurrentChat: () => boolean;
  openSettings: () => void;
  changeModel: (payload: { model: string; provider?: string }) => Promise<void>;
  watchTypedSend: (
    targetId: string,
  ) => { bind: (submissionId: string) => void; close: () => void } | null;
  takeBack: (turn: OwnTurn, again: boolean, command: string) => Promise<void>;
  openVoice: () => void;
  speechOwner: SpeechOwner;
  typedLease: RefObject<SpeechLease | null>;
  onSetup: () => void;
}) {
  useRenderCounter("composer");
  const uploading = !!cancelUpload;
  const { draft, queuedDraft, connection, gatewayUsesTailscale, vpnActive } = useAppStore((s) => ({
    draft: s.drafts[id] ?? "",
    queuedDraft: s.queuedDrafts[id],
    connection: s.connection,
    gatewayUsesTailscale: s.gatewayUsesTailscale,
    vpnActive: s.vpnActive,
  }));
  const outbox = useAppStore((s) => s.outbox.filter((item) => item.session_id === id));
  const queuedEdits = useAppStore((s) => s.queuedEdits.filter((edit) => edit.session_id === id));
  const queuedStatus = queuedDraftStatus(queuedDraft, chat);
  const talkUnavailable = !!(
    chat?.sessionUnavailable ||
    chat?.localRecovery ||
    isProvisionalSessionId(id)
  );
  const [submitting, setSubmitting] = useState(false),
    [btwBusy, setBtwBusy] = useState(false),
    [steerMode, setSteerMode] = useState(false),
    [steerBusy, setSteerBusy] = useState(false),
    [suggestions, setSuggestions] = useState<string[]>([]),
    [typedMention, setMention] = useState<Mention | null>(null),
    [menu, setMenu] = useState<ComposerPage | null>(null),
    [noticesHeight, setNoticesHeight] = useState(0),
    [discarded, setDiscarded] = useState<UndoOffer | null>(null);
  useBack(steerMode, () => setSteerMode(false));
  const notices = useRef<ComponentRef<typeof ScrollView>>(null);
  const result = chat?.btwReplies?.findLast((reply) => reply.kind === "command")?.id;
  const lastResult = useRef({ id, result });
  const resultTop = useRef(0);
  const readingResult = useRef(false);
  const submitFlight = useRef<object | null>(null);
  const btwFlight = useRef<object | null>(null);
  const steerFlight = useRef<object | null>(null);
  const focusQueuedDraft = useRef(false);
  const focusAfterMenu = useRef(false);
  const cursorAfterMention = useRef<number | null>(null);
  const addImageButton = useRef<ComponentRef<typeof Pressable>>(null);
  const messageInput = useRef<ComponentRef<typeof TextInput> | null>(null);
  useChatReset(id, endpointEpoch, navigationRevision, () => {
    setDiscarded(null);
    submitFlight.current = null;
    setSubmitting(false);
    btwFlight.current = null;
    setBtwBusy(false);
    steerFlight.current = null;
    setSteerBusy(false);
    setSteerMode(false);
    setSuggestions([]);
    setMention(null);
    setMenu(null);
  });
  const assertEndpoint = () => appManager.assertEndpointEpoch(endpointEpoch);
  useEffect(() => {
    if (!draft.startsWith("/") || isProvisionalSessionId(id)) {
      // Setting an empty list again would draw the composer a second time for each key.
      if (suggestions.length) setSuggestions([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void appManager
        .request("complete.slash", { text: draft, session_id: id })
        .then((r: any) => {
          const entries = Array.isArray(r) ? r : (r?.items ?? r?.matches ?? r?.commands ?? []);
          if (live && appManager.getEndpointEpoch() === endpointEpoch && Array.isArray(entries))
            setSuggestions(
              entries
                .map((x: any) => (typeof x === "string" ? x : (x.name ?? x.text ?? "")))
                .filter(Boolean)
                .slice(0, 6),
            );
        })
        .catch(() => {});
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Only the draft asks for other suggestions.
  }, [draft, endpointEpoch, id]);
  const status = chatStatus({
    connection,
    gatewayUsesTailscale,
    vpnActive,
    connectionGrace,
    submitting,
    uploading,
    unavailable: !!(chat?.sessionUnavailable || chat?.localRecovery),
    running: !!chat?.running,
    streaming: !!chat?.streaming,
    promptCount: chat?.prompts.length ?? 0,
    queuedCount: waitingPrompts(chat?.pending ?? []).length,
    unknownCount: unknownPrompts(chat?.pending ?? []).length,
    unsentCount: outbox.filter((item) => !item.error).length,
    failedCount:
      outbox.filter((item) => !!item.error).length +
      queuedEdits.filter((item) => !!item.error).length,
    acceptedCount: (chat?.localMessages ?? []).filter((item) => item.status === "accepted").length,
  });
  function startSubmit() {
    const captured = appManager.captureDraft(id);
    if (
      submitFlight.current ||
      uploading ||
      appManager.isDraftVersionInFlight(id, captured.version) ||
      chat?.sessionUnavailable ||
      chat?.localRecovery ||
      (!captured.text.trim() && !attachments.length)
    )
      return;
    const flight = {};
    submitFlight.current = flight;
    setSubmitting(true);
    void submit(captured)
      .catch((e) => {
        if (isCurrentChat()) showError("Could not send", e);
      })
      .finally(() => {
        if (submitFlight.current === flight) {
          submitFlight.current = null;
          setSubmitting(false);
        }
      });
  }
  const editedId = queuedDraft?.admission_id;
  useEffect(() => {
    if (
      steerMode &&
      (!chat?.running ||
        attachments.length > 0 ||
        editedId !== undefined ||
        chat?.sessionUnavailable ||
        chat?.localRecovery)
    ) {
      setSteerMode(false);
    }
  }, [
    steerMode,
    chat?.running,
    attachments.length,
    editedId,
    chat?.sessionUnavailable,
    chat?.localRecovery,
  ]);
  useEffect(() => {
    if (editedId !== undefined && focusQueuedDraft.current) messageInput.current?.focus();
    focusQueuedDraft.current = false;
  }, [editedId]);
  useEffect(() => {
    if (menu || !focusAfterMenu.current) return;
    focusAfterMenu.current = false;
    // Android gives the chat its focus back a moment after the menu has closed.
    const timer = setTimeout(() => messageInput.current?.focus(), 100);
    return () => clearTimeout(timer);
  }, [menu]);
  // The draft can also change without a key, for example when it is sent.
  const mention =
    typedMention &&
    !queuedDraft &&
    !isProvisionalSessionId(id) &&
    draft.startsWith(typedMention.word, typedMention.start)
      ? typedMention
      : null;
  function changeDraft(text: string) {
    const before = appManager.captureDraft(id).text;
    appManager.setDraft(id, text);
    setMention(mentionTyped(before, text));
  }
  function openMenu(page: ComposerPage) {
    // Otherwise the input counts as focused, and focusing it later does not bring the keyboard back.
    Keyboard.dismiss();
    setMenu(page);
  }
  /** From the menu, which then gives the input its focus back. */
  function fillDraft(change: (draft: string) => string) {
    if (!isCurrentChat()) return;
    appManager.setDraft(id, change(appManager.captureDraft(id).text));
    focusAfterMenu.current = true;
  }
  function startMention() {
    fillDraft((draft) => `${/\S$/.test(draft) ? `${draft} ` : draft}@`);
    setMention(mentionTyped("", appManager.captureDraft(id).text));
  }
  function chooseMention(item: MentionItem) {
    const done = mention && withMention(appManager.captureDraft(id).text, mention, item);
    if (!done) return;
    cursorAfterMention.current = done.cursor;
    appManager.setDraft(id, done.text);
    setMention(done.next);
  }
  useEffect(() => {
    const cursor = cursorAfterMention.current;
    cursorAfterMention.current = null;
    // The browser has no such function, and puts the cursor at the end.
    if (cursor !== null) messageInput.current?.setSelection?.(cursor, cursor);
  }, [draft]);
  function submitQueuedDraft() {
    void appManager.submitQueuedDraft(id).catch((e) => {
      if (isCurrentChat()) showError("Could not update the queued message", e);
    });
  }
  const currentDraft = id ? appManager.captureDraft(id) : null;
  const draftVersionInFlight =
    !!id && currentDraft !== null && appManager.isDraftVersionInFlight(id, currentDraft.version);
  const canSubmitQueuedDraft =
    queuedStatus === "queued" &&
    !!queuedDraft?.text.trim() &&
    !chat?.sessionUnavailable &&
    !chat?.localRecovery;
  const steerUi = getSteerUiState({
    running: !!chat?.running,
    draft,
    attachmentCount: attachments.length,
    steerMode,
    steerBusy,
    uploading,
    submitting: submitting || draftVersionInFlight,
    sessionUnavailable: !!chat?.sessionUnavailable,
    localRecovery: !!chat?.localRecovery,
  });
  const canSendBtw =
    !queuedDraft &&
    !!chat?.running &&
    !!draft.trim() &&
    !attachments.length &&
    !steerUi.modeActive &&
    !chat.sessionUnavailable &&
    !chat.localRecovery &&
    !submitting &&
    !steerBusy &&
    !btwBusy &&
    !draftVersionInFlight;
  function startSteer() {
    const captured = appManager.captureDraft(id);
    const trimmed = captured.text.trim();
    if (
      steerFlight.current ||
      uploading ||
      submitting ||
      appManager.isDraftVersionInFlight(id, captured.version) ||
      !chat?.running ||
      attachments.length > 0 ||
      chat.sessionUnavailable ||
      chat.localRecovery ||
      !trimmed
    )
      return;
    const flight = {};
    steerFlight.current = flight;
    setSteerBusy(true);
    void appManager
      .steer(id, trimmed, captured)
      .then(() => {
        if (!isCurrentChat()) return;
        setSteerMode(false);
      })
      .catch((e) => {
        if (isCurrentChat()) Alert.alert("Could not steer", formatSteerError(e));
      })
      .finally(() => {
        if (steerFlight.current === flight) {
          steerFlight.current = null;
          setSteerBusy(false);
        }
      });
  }
  function handleSteerPress() {
    if (steerUi.pressAction === "enter_mode") {
      setSteerMode(true);
      messageInput.current?.focus();
    } else if (steerUi.pressAction === "exit_mode") {
      setSteerMode(false);
    } else if (steerUi.pressAction === "send_steer") {
      startSteer();
    }
  }
  function startBtw() {
    const captured = appManager.captureDraft(id);
    const trimmed = captured.text.trim();
    if (
      btwFlight.current ||
      uploading ||
      submitting ||
      steerBusy ||
      appManager.isDraftVersionInFlight(id, captured.version) ||
      !canSendBtw ||
      !trimmed
    )
      return;
    const flight = {};
    btwFlight.current = flight;
    setBtwBusy(true);
    void appManager
      .sendBtw(id, trimmed, captured)
      .catch((e) => {
        if (isCurrentChat()) showError("Could not send /btw", e);
      })
      .finally(() => {
        if (btwFlight.current === flight) {
          btwFlight.current = null;
          setBtwBusy(false);
        }
      });
  }
  async function submit(captured: ReturnType<typeof appManager.captureDraft>) {
    assertEndpoint();
    if (chat?.sessionUnavailable || chat?.localRecovery)
      throw new Error("Copy your saved text into an available session to send it.");
    if (!captured.text.trim() && !attachments.length) return;
    const releaseDraftOperation = appManager.beginDraftOperation(id, captured, "send");
    try {
      const targetId = await appManager.resolvePendingCreate(id);
      assertEndpoint();
      if (
        appManager.getNavigationRevision() !== navigationRevision ||
        appManager.getState().activeSessionId !== targetId
      )
        return;
      const capturedForTarget = targetId === id ? captured : appManager.captureDraft(targetId);
      const textToSend = capturedForTarget.text;
      /** Sends it with the images of the draft. Other commands leave them there. */
      const sendTyped = async (text: string) => {
        // An image can be taken out while Hermes answers a command.
        const draft = appManager.getState().chats[targetId]?.draftAttachments ?? [];
        const images = attachments.filter(({ path }) => draft.some((item) => item.path === path));
        const watch = watchTypedSend(targetId);
        try {
          const submission = await appManager.send(
            targetId,
            text,
            images.map(({ path, mime }) => ({ path, mime })),
          );
          if (submission) watch?.bind(submission);
          else watch?.close();
        } catch (error) {
          watch?.close();
          throw error;
        }
        assertEndpoint();
        if (images.length && appManager.getState().activeSessionId === targetId)
          void appManager
            .setDraftAttachments(
              targetId,
              (appManager.getState().chats[targetId]?.draftAttachments ?? []).filter(
                (item) => !images.some((sent) => sent.path === item.path),
              ),
            )
            .catch(() =>
              Alert.alert("Could not save draft images", "Keep the app open and try again."),
            );
      };
      const parsed = parseSlash(textToSend);
      if (parsed && parsed.name) {
        const { name: rawName, arg } = parsed;
        if (rawName === "model" && !arg) {
          if (isCurrentChat()) openSettings();
          return;
        }
        const payload = rawName === "model" ? modelPayload(arg) : null;
        if (rawName === "model" && payload) {
          await changeModel(payload);
        } else if (rawName === "model") {
          const result: any = await appManager.request("slash.exec", {
            session_id: targetId,
            command: textToSend,
          });
          assertEndpoint();
          appManager.showCommandResult(targetId, "/model", commandText(result));
        } else if (rawName === "undo" || rawName === "retry") {
          if (arg)
            throw new Error(`/${rawName} is for the last turn only, so nothing goes after it.`);
          const turn = lastOwnTurn(chat?.messages ?? []);
          if (!turn) throw new Error("There is no message in this chat that can be taken back.");
          await takeBack(turn, rawName === "retry", textToSend);
          return;
        } else if (rawName === "branch" || rawName === "compress") {
          const result: any = await appManager
            .mutate(
              targetId,
              rawName,
              arg ? { [rawName === "branch" ? "title" : "focus"]: arg } : {},
            )
            .catch((error: unknown) => {
              throw rawName === "branch" ? new Error(describeBranchError(error)) : error;
            });
          assertEndpoint();
          if (result.branched_session_id && isCurrentChat())
            await appManager.openSession(result.branched_session_id);
          if (rawName === "compress")
            appManager.showCommandResult(targetId, "/compress", commandText(result));
        } else {
          const directive: any = await appManager.command(targetId, rawName, arg);
          assertEndpoint();
          if (directive.type === "send" || directive.type === "skill") {
            await sendTyped(directive.message ?? textToSend);
          } else if (directive.type === "prefill") {
            appManager.replaceCapturedDraft(targetId, capturedForTarget, directive.message ?? "");
            return;
          } else if (directive.type === "exec" || directive.type === "plugin")
            appManager.showCommandResult(targetId, `/${rawName}`, commandText(directive));
          else if (directive.type === "alias") {
            appManager.replaceCapturedDraft(
              targetId,
              capturedForTarget,
              `/${directive.target ?? ""} ${arg}`.trim(),
            );
            return;
          }
        }
        assertEndpoint();
        appManager.replaceCapturedDraft(targetId, capturedForTarget, "");
        return;
      }
      await sendTyped(textToSend);
    } finally {
      releaseDraftOperation();
    }
  }
  const canStop = !!chat?.running && connection === "ready";
  const stop = async () => {
    try {
      if ((await appManager.stop(id))?.hold_stored === false)
        Alert.alert(
          "The queue is paused for now",
          "Hermes could not save the pause. If it restarts on the PC, the queued messages run.",
        );
    } catch (error) {
      showError("Could not stop", error);
    }
  };
  // What was added last, and what belongs to the input, is at the end. Only the result of a command
  // is read from its first line, so it stays there until the owner types again.
  const showNewest = () =>
    readingResult.current
      ? notices.current?.scrollTo({ y: resultTop.current, animated: false })
      : notices.current?.scrollToEnd({ animated: false });
  useEffect(() => {
    const last = lastResult.current;
    lastResult.current = { id, result };
    readingResult.current = !!result && last.id === id && last.result !== result;
    // The keyboard leaves no room for more than a line of it.
    if (readingResult.current) Keyboard.dismiss();
  }, [id, result]);
  useEffect(() => {
    if (draft) readingResult.current = false;
  }, [draft]);
  return (
    <>
      {/* Gives way when space is short, so that only the input takes space from the messages. */}
      <ScrollView
        ref={notices}
        keyboardShouldPersistTaps="handled"
        persistentScrollbar
        contentContainerStyle={{ paddingHorizontal: 12, gap: 8 }}
        onContentSizeChange={(_width, height) => {
          if (height === noticesHeight) return;
          setNoticesHeight(height);
          showNewest();
        }}
        onLayout={showNewest}
        style={{ flexGrow: 0, flexShrink: 1000, minHeight: Math.min(noticesHeight, 60) }}
      >
        <BtwReplyDrawer
          btwReplies={chat?.btwReplies}
          onDismiss={(replyId) => appManager.dismissBtw(id, replyId)}
          onResultTop={(top) => {
            resultTop.current = top;
            if (readingResult.current) showNewest();
          }}
        />
        {outbox
          .filter((item) => item.error)
          .map((item) => (
            <Card key={item.submission_id} style={{ borderColor: colors.warning, borderWidth: 1 }}>
              <Text style={{ color: colors.warning }}>Message not sent: {item.error}</Text>
              <Text numberOfLines={2} style={ui.muted}>
                {item.text || "(Image message)"}
              </Text>
              {!!item.attachments?.length && (
                <Text style={ui.muted}>{item.attachments.length} image attachment(s)</Text>
              )}
              <View style={[ui.row, { flexWrap: "wrap" }]}>
                <Button
                  label="Copy message"
                  secondary
                  onPress={() => void Clipboard.setStringAsync(item.text)}
                />
                <Button
                  label="Retry"
                  secondary
                  disabled={!!(chat?.sessionUnavailable || chat?.localRecovery)}
                  onPress={() =>
                    void appManager
                      .retryOutbox(item.submission_id)
                      .catch((e) => showError("Retry failed", e))
                  }
                />
                <Button
                  label="Discard"
                  secondary
                  onPress={singleTap(
                    () =>
                      void appManager
                        .discardOutbox(item.submission_id)
                        .then((undo) => undo && setDiscarded({ text: "Message discarded", undo }))
                        .catch((e) => showError("Discard failed", e)),
                  )}
                />
              </View>
            </Card>
          ))}
        {chat?.modelNotice && !chat.modelNotice.dismissed && (
          <ModelNoticeCard
            sessionId={id}
            notice={chat.modelNotice}
            disabled={!!(chat.sessionUnavailable || chat.localRecovery)}
          />
        )}
        <QueuedMessages
          sessionId={id}
          onDiscarded={setDiscarded}
          chat={chat}
          edits={queuedEdits}
          editing={queuedDraft}
          onEdit={() => {
            focusQueuedDraft.current = true;
          }}
        />
        {(status || chat?.running || btwBusy || steerBusy) && (
          <View
            accessibilityLiveRegion="polite"
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              justifyContent: "flex-end",
              alignItems: "center",
              gap: 8,
              paddingHorizontal: 4,
              paddingVertical: 5,
            }}
          >
            {status &&
              (status.spinning ? (
                <ActivityIndicator size="small" color={colors.accent} />
              ) : (
                <Ionicons
                  name="sparkles"
                  size={17}
                  color={status.tone === "warning" ? colors.warning : colors.accent}
                />
              ))}
            <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 100 }}>
              {status && (
                <>
                  <Text
                    style={{
                      color: status.tone === "warning" ? colors.warning : colors.accent,
                      fontSize: 13,
                      fontWeight: "700",
                    }}
                  >
                    {status.label}
                  </Text>
                  {!!status.detail && (
                    <Text style={[ui.muted, { fontSize: 12 }]}>{status.detail}</Text>
                  )}
                </>
              )}
            </View>
            {!connectionGrace && <ConnectionActions connection={connection} onSetup={onSetup} />}
            {(canSendBtw || btwBusy) && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  btwBusy ? "Asking side question" : "Ask non-blocking side question with /btw"
                }
                disabled={btwBusy || !canSendBtw}
                onPress={settledTap(startBtw)}
                style={{
                  minHeight: 48,
                  paddingHorizontal: 12,
                  borderRadius: 16,
                  backgroundColor: colors.lavenderSurface,
                  borderColor: colors.lavender,
                  borderWidth: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: btwBusy ? 0.65 : 1,
                }}
              >
                <Text style={{ color: colors.lavender, fontSize: 13, fontWeight: "700" }}>
                  {btwBusy ? "Asking /btw…" : "BTW"}
                </Text>
              </Pressable>
            )}
            {steerUi.visible && !queuedDraft && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={steerUi.accessibilityLabel}
                accessibilityState={{
                  selected: steerUi.modeActive,
                  busy: steerBusy,
                  disabled: steerUi.disabled,
                }}
                disabled={steerUi.disabled}
                onPress={settledTap(handleSteerPress)}
                style={{
                  minHeight: 48,
                  justifyContent: "center",
                  opacity: steerUi.disabled ? 0.55 : 1,
                }}
              >
                <View
                  style={
                    steerUi.modeActive || steerBusy
                      ? {
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          borderRadius: 16,
                          backgroundColor: colors.accentSurface,
                          borderColor: colors.accent,
                          borderWidth: 1,
                        }
                      : { paddingHorizontal: 10 }
                  }
                >
                  <Text
                    style={{
                      color: colors.accent,
                      fontSize: steerUi.modeActive || steerBusy ? 13 : undefined,
                      fontWeight: steerUi.modeActive || steerBusy ? "700" : undefined,
                    }}
                  >
                    {steerUi.label}
                  </Text>
                </View>
              </Pressable>
            )}
          </View>
        )}

        {queuedDraft && (
          <QueuedDraftBar
            sessionId={id}
            draft={queuedDraft}
            status={queuedStatus}
            disabled={!!(chat?.sessionUnavailable || chat?.localRecovery)}
          />
        )}
        {!queuedDraft && !!attachments.length && (
          <ScrollView horizontal>
            {attachments.map((a, i) => (
              <Pressable
                key={a.path}
                accessibilityRole="button"
                accessibilityLabel={`Remove image ${i + 1}`}
                onPress={settledTap(() => setAttachments((old) => old.filter((_, n) => n !== i)))}
              >
                <Image
                  source={{ uri: a.uri }}
                  style={{
                    width: 60,
                    height: 60,
                    borderRadius: 10,
                    marginRight: 8,
                  }}
                />
                <Text style={ui.muted}>Remove</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        {mention && (
          <MentionBar
            key={mention.start}
            sessionId={id}
            word={mention.word}
            onChoose={chooseMention}
          />
        )}
        {!queuedDraft && !mention && (!!suggestions.length || draft === "/") && (
          <View style={[ui.row, { flexWrap: "wrap" }]}>
            {suggestions.map((s) => (
              <Pressable
                key={s}
                accessibilityRole="button"
                onPress={settledTap(() =>
                  appManager.setDraft(id, s.startsWith("/") ? `${s} ` : `/${s} `),
                )}
                style={{
                  minWidth: 48,
                  minHeight: 48,
                  paddingHorizontal: 6,
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: colors.accent }}>{s}</Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              onPress={singleTap(() => openMenu("commands"))}
              style={{ minHeight: 48, paddingHorizontal: 6, justifyContent: "center" }}
            >
              <Text style={{ color: colors.accent, fontWeight: "700" }}>All commands</Text>
            </Pressable>
          </View>
        )}
        {/* Last, because its time is short and the end is what shows when space is short. */}
        <UndoBar
          offer={discarded}
          onClose={(done) => setDiscarded((offer) => (offer === done ? null : offer))}
        />
      </ScrollView>
      <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12 }}>
        <View>
          <TypedReplyAudio
            playback={speechOwner.playback}
            leaseRef={typedLease}
            fallbackFocus={addImageButton}
          />
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-end",
              backgroundColor: colors.surface,
              borderRadius: 28,
              borderWidth: 1,
              borderColor: steerUi.modeActive || queuedDraft ? colors.accent : "transparent",
              minHeight: 58,
              paddingHorizontal: 4,
              paddingVertical: 5,
            }}
          >
            <Pressable
              ref={addImageButton}
              accessibilityRole="button"
              accessibilityLabel={cancelUpload ? "Cancel upload" : "Add to message"}
              disabled={
                !cancelUpload &&
                (!!queuedDraft || !!(chat?.sessionUnavailable || chat?.localRecovery))
              }
              onPress={cancelUpload ? settledTap(cancelUpload) : singleTap(() => openMenu("menu"))}
              style={{
                width: 48,
                height: 48,
                alignItems: "center",
                justifyContent: "center",
                opacity:
                  !cancelUpload && (queuedDraft || chat?.sessionUnavailable || chat?.localRecovery)
                    ? 0.4
                    : 1,
              }}
            >
              <Ionicons name={cancelUpload ? "close" : "add"} size={26} color={colors.accent} />
            </Pressable>
            {/* Beside the input, which is always in view, and away from Send. */}
            {canStop && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Stop turn"
                onPress={singleTap(() => void stop())}
                style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
              >
                <Ionicons name="stop-circle-outline" size={28} color={colors.danger} />
              </Pressable>
            )}
            <MessageInput
              key={`${endpointEpoch}:${id}:${queuedDraft?.admission_id ?? ""}`}
              inputRef={messageInput}
              value={queuedDraft ? queuedDraft.text : draft}
              label={queuedDraft ? "Queued message" : "Message"}
              placeholder={queuedDraft ? "Edit queued message…" : steerUi.placeholder}
              onChangeText={(t) =>
                queuedDraft ? appManager.editQueuedDraft(id, t) : changeDraft(t)
              }
            />
            {queuedDraft && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send edited message"
                accessibilityState={{ disabled: !canSubmitQueuedDraft }}
                disabled={!canSubmitQueuedDraft}
                onPress={singleTap(submitQueuedDraft)}
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.accent,
                  opacity: canSubmitQueuedDraft ? 1 : 0.4,
                }}
              >
                <Ionicons name="checkmark" size={24} color={colors.ink} />
              </Pressable>
            )}
            {!queuedDraft && composerActions(draft, attachments.length).showVoice && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Talk in this chat"
                disabled={talkUnavailable}
                onPress={settledTap(() => openVoice())}
                style={{
                  width: 48,
                  height: 48,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: talkUnavailable ? 0.4 : 1,
                }}
              >
                <Ionicons name="pulse-outline" size={22} color={colors.accent} />
              </Pressable>
            )}
            {!queuedDraft && composerActions(draft, attachments.length).showSend && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={steerUi.composerSubmitLabel}
                disabled={
                  uploading ||
                  submitting ||
                  steerBusy ||
                  draftVersionInFlight ||
                  !!(chat?.sessionUnavailable || chat?.localRecovery) ||
                  (!draft.trim() && !attachments.length)
                }
                onPress={singleTap(() => {
                  if (steerUi.composerSubmitAction === "steer") startSteer();
                  else startSubmit();
                })}
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.accent,
                  opacity:
                    uploading ||
                    submitting ||
                    steerBusy ||
                    draftVersionInFlight ||
                    chat?.sessionUnavailable ||
                    chat?.localRecovery ||
                    (!draft.trim() && !attachments.length)
                      ? 0.4
                      : 1,
                }}
              >
                <Ionicons
                  name={steerUi.composerSubmitAction === "steer" ? "return-up-forward" : "send"}
                  size={21}
                  color={colors.ink}
                />
              </Pressable>
            )}
          </View>
        </View>
      </View>
      <ComposerMenu
        sessionId={id}
        page={menu}
        onPage={setMenu}
        onPhoto={(camera) =>
          void attach(camera).catch((e) => showError("Could not attach image", e))
        }
        onPhoneFile={() =>
          void attachFile().catch((e) => showError("Could not attach the file", e))
        }
        onCommand={(name) => fillDraft((draft) => withCommand(draft, name))}
        onPrompt={(prompt) => fillDraft((draft) => withPrompt(draft, prompt))}
        onFile={isProvisionalSessionId(id) ? undefined : startMention}
      />
    </>
  );
}
