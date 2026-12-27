import { useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { appManager } from "../state";
import { originalLeftQueue } from "../state/queuedEdits";
import type { ChatState, QueuedDraft, QueuedEdit } from "../types";
import { colors } from "../theme";
import { shortened } from "./chatRow";
import { queueControl, unknownPrompts, waitingPrompts } from "./pendingQueue";
import { formatSteerError } from "./steerControls";
import { settledTap, singleTap } from "./tapGuard";
import { Button, Card, ui } from "./UI";
import type { UndoOffer } from "./UndoBar";
import { showError } from "./showError";

const obj = (value: unknown) =>
  (value && typeof value === "object" ? value : {}) as Record<string, any>;
const promptText = (value: Record<string, any>) =>
  typeof value.text === "string" ? value.text : "";
const report = (title: string) => (error: unknown) => showError(title, error);

type QueueChat = Pick<
  ChatState,
  "pending" | "queueHeld" | "snapshot" | "sessionUnavailable" | "localRecovery"
>;

/** Whether the message being edited is still waiting, has left the queue, or is not known yet. */
export function queuedDraftStatus(
  draft: QueuedDraft | undefined,
  chat: QueueChat | undefined,
): "none" | "queued" | "gone" | "unknown" {
  if (!draft) return "none";
  if (waitingPrompts(chat?.pending ?? []).some((p) => obj(p).admission_id === draft.admission_id))
    return "queued";
  return chat?.snapshot && !chat.sessionUnavailable ? "gone" : "unknown";
}

function RowAction({
  label,
  about,
  onPress,
  warning,
}: {
  label: string;
  /** The message, because each queued one has the same actions. */
  about: string;
  onPress: () => void;
  warning?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${shortened(about)}`}
      onPress={settledTap(onPress)}
      style={{ minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" }}
    >
      <Text style={{ color: warning ? colors.warning : colors.accent }}>{label}</Text>
    </Pressable>
  );
}

/** Refused edits and the messages that wait for the running turn to finish. */
export function QueuedMessages({
  sessionId,
  chat,
  edits,
  editing,
  onEdit,
  onDiscarded,
}: {
  sessionId: string;
  chat: QueueChat | undefined;
  edits: QueuedEdit[];
  editing: QueuedDraft | undefined;
  onEdit: () => void;
  onDiscarded: (offer: UndoOffer) => void;
}) {
  const pending = chat?.pending ?? [];
  const unavailable = !!(chat?.sessionUnavailable || chat?.localRecovery);
  const [shownFor, setShownFor] = useState<string | null>(null);
  const shown = shownFor === sessionId;
  const waiting = waitingPrompts(pending);
  const many = waiting.length > 2;
  return (
    <>
      {edits
        .filter((edit) => edit.error)
        .map((edit) => (
          <Card key={edit.submission_id} style={{ borderColor: colors.warning, borderWidth: 1 }}>
            <Text style={{ color: colors.warning }}>Queued edit failed: {edit.error}</Text>
            <Text numberOfLines={2} style={ui.muted}>
              {edit.text}
            </Text>
            <View style={[ui.row, { flexWrap: "wrap" }]}>
              <Button
                label="Copy edit"
                secondary
                onPress={() => void Clipboard.setStringAsync(edit.text)}
              />
              {originalLeftQueue(edit) ? (
                <Button
                  label="Send as new message"
                  secondary
                  disabled={unavailable}
                  onPress={singleTap(
                    () =>
                      void appManager
                        .sendQueuedEditAsNew(edit.submission_id)
                        .catch(report("Could not send")),
                  )}
                />
              ) : (
                <Button
                  label="Retry"
                  secondary
                  disabled={unavailable}
                  onPress={singleTap(
                    () =>
                      void appManager
                        .retryQueuedEdit(edit.submission_id)
                        .catch(report("Retry failed")),
                  )}
                />
              )}
              <Button
                label="Discard"
                secondary
                onPress={singleTap(
                  () =>
                    void appManager
                      .discardQueuedEdit(edit.submission_id)
                      .then((undo) => undo && onDiscarded({ text: "Edit discarded", undo }))
                      .catch(report("Discard failed")),
                )}
              />
            </View>
          </Card>
        ))}
      {chat?.queueHeld && waiting.length > 0 && (
        <Card style={{ borderColor: colors.warning, borderWidth: 1 }}>
          <Text accessibilityLiveRegion="polite" style={ui.text}>
            The queue is paused after a Stop.{" "}
            {waiting.length === 1 ? "This message" : "These messages"} will run when you resume it
            or send another message.
          </Text>
          <Button
            label="Resume queue"
            secondary
            disabled={unavailable}
            onPress={singleTap(
              () => void appManager.resumeQueue(sessionId).catch(report("Could not resume")),
            )}
          />
        </Card>
      )}
      {many && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${waiting.length} queued messages`}
          accessibilityState={{ expanded: shown }}
          onPress={settledTap(() => setShownFor(shown ? null : sessionId))}
          style={{ minHeight: 48, justifyContent: "center" }}
        >
          <Text style={{ color: colors.accent, fontWeight: "700" }}>
            {shown ? "▾" : "▸"} {waiting.length} queued messages
          </Text>
        </Pressable>
      )}
      {[...(many && !shown ? [] : waiting), ...unknownPrompts(pending)].map((value, index) => {
        const prompt = obj(value);
        const admission = String(prompt.admission_id ?? "");
        const updating = edits.find((edit) => !edit.error && edit.admission_id === admission);
        const open = editing?.admission_id === admission;
        const label = updating
          ? "Updating"
          : open
            ? "Editing"
            : prompt.status === "unknown"
              ? "Delivery uncertain"
              : "Queued";
        const message = updating ? updating.text : promptText(prompt);
        return (
          <View key={admission || index} style={[ui.row, { flexWrap: "wrap", rowGap: 0 }]}>
            {/* The actions go to the next line when they leave too little of the message. */}
            <Text
              style={[ui.muted, { flexGrow: 1, flexShrink: 1, flexBasis: 100 }]}
              numberOfLines={1}
            >
              {label}: {message}
            </Text>
            <View style={[ui.row, { marginLeft: "auto" }]}>
              {prompt.status === "unknown" && (
                <RowAction
                  label="Discard unknown"
                  about={message}
                  warning
                  onPress={() =>
                    Alert.alert(
                      "Discard this message?",
                      "Hermes may already have started it. You cannot undo this.",
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Discard",
                          style: "destructive",
                          onPress: () =>
                            void appManager
                              .request("prompt.resolve_unknown", {
                                session_id: sessionId,
                                admission_id: admission,
                                execution_generation:
                                  prompt.execution_generation ??
                                  chat?.snapshot?.execution_generation,
                              })
                              .catch(report("Could not resolve prompt")),
                        },
                      ],
                    )
                  }
                />
              )}
              {prompt.status === "queued" && !updating && !open && (
                <>
                  {/* One edit at a time, so that opening another cannot lose the first. */}
                  {!editing && !!admission && queueControl(prompt, "replace") && (
                    <RowAction
                      label="Edit"
                      about={message}
                      onPress={() => {
                        onEdit();
                        appManager.beginQueuedDraft(sessionId, admission, promptText(prompt));
                      }}
                    />
                  )}
                  {queueControl(prompt, "steer") && (
                    <RowAction
                      label="Steer"
                      about={message}
                      onPress={() =>
                        void appManager
                          .steerQueued(sessionId, admission)
                          .catch((e) => Alert.alert("Could not steer", formatSteerError(e)))
                      }
                    />
                  )}
                  <RowAction
                    label="Cancel"
                    about={message}
                    warning
                    onPress={() =>
                      void appManager
                        .cancelQueued(sessionId, admission)
                        .then((started) => {
                          if (started)
                            Alert.alert(
                              "Hermes had already started",
                              "This message had just left the queue, so Hermes stopped working on it. What it had done by then stays done.",
                            );
                        })
                        .catch(report("Could not cancel"))
                    }
                  />
                </>
              )}
            </View>
          </View>
        );
      })}
    </>
  );
}

/** Says that the composer holds a queued message, and what can be done when it has left the queue. */
export function QueuedDraftBar({
  sessionId,
  draft,
  status,
  disabled,
}: {
  sessionId: string;
  draft: QueuedDraft;
  status: ReturnType<typeof queuedDraftStatus>;
  disabled: boolean;
}) {
  const gone = status === "gone";
  return (
    <View style={{ gap: 6, paddingHorizontal: 8 }}>
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: gone ? colors.warning : colors.accent, fontSize: 13, fontWeight: "700" }}
      >
        {gone ? "This message has already left the queue" : "Editing queued message"}
      </Text>
      {gone && (
        <Text style={[ui.muted, { fontSize: 12 }]}>
          Your edit was not sent. You can send it as another message.
        </Text>
      )}
      {status === "unknown" && (
        <Text style={[ui.muted, { fontSize: 12 }]}>
          You can send this once the queue has loaded from Hermes.
        </Text>
      )}
      <View style={[ui.row, { flexWrap: "wrap" }]}>
        {gone && (
          <Button
            label="Send as new message"
            secondary
            disabled={disabled || !draft.text.trim()}
            onPress={singleTap(
              () => void appManager.sendQueuedDraftAsNew(sessionId).catch(report("Could not send")),
            )}
          />
        )}
        <Button
          label={gone ? "Discard edit" : "Cancel edit"}
          secondary
          onPress={singleTap(() => appManager.discardQueuedDraft(sessionId))}
        />
      </View>
    </View>
  );
}
