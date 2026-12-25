import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Sheet } from "./Sheet";
import { colors } from "../theme";
import { Button, ui } from "./UI";
import { actionHaptic } from "./haptics";
import { sliceSelection } from "./chatActions";
import { createShareLaunchGate } from "./destinationShare";
import { DestinationSharePanel, type DestinationShareDraft } from "./DestinationShareSheet";
import { outboundShare } from "../sharing/outboundShare";
import { describeError } from "./describeError";
import { sameTurn, type OwnTurn } from "./lastTurn";
import { isSecondTap, singleTap } from "./tapGuard";

export type MessageActionTarget = {
  content: string;
  canRead: boolean;
  /** Its place in the transcript, once Hermes has saved it. */
  rowId?: unknown;
};
/** What the owner is about to take back. */
type Ask = { turn: OwnTurn; again: boolean };
export function MessageActionSheet({
  target,
  onClose,
  onQuote,
  onRead,
  turn,
  onTakeBack,
  isCurrent,
}: {
  target: MessageActionTarget | null;
  onClose: () => void;
  onQuote: (content: string, start: number, end: number) => void;
  onRead: (content: string) => void;
  /** The last turn, when the message is part of it and it can be taken back now. */
  turn: OwnTurn | null;
  onTakeBack: (turn: OwnTurn, again: boolean) => Promise<void>;
  isCurrent: () => boolean;
}) {
  const [mode, setMode] = useState<"menu" | "select" | "destination" | "undo">("menu");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [destinationDraft, setDestinationDraft] = useState<DestinationShareDraft | null>(null);
  const targetRef = useRef(target);
  targetRef.current = target;
  const shareGate = useRef(createShareLaunchGate());
  useEffect(() => {
    setMode("menu");
    setSelection({ start: 0, end: 0 });
    setDestinationDraft(null);
    setAsk(null);
    setBusy(false);
    setError("");
    shareGate.current.reset();
  }, [target]);
  const content = target?.content ?? "";
  const selected = sliceSelection(content, selection.start, selection.end);
  const current = () => !!target && targetRef.current === target && isCurrent();
  const quote = (start: number, end: number) => {
    if (!current()) return;
    onQuote(content, start, end);
    onClose();
  };
  const copy = (value: string) => {
    if (!current() || !value) return;
    void Clipboard.setStringAsync(value)
      .then(() => {
        if (current()) onClose();
      })
      .catch(() => {
        if (current()) Alert.alert("Could not copy", "Please try again.");
      });
  };
  const share = (value: string) => {
    if (!current() || !value) return;
    void shareGate.current
      .run(current, () => outboundShare.shareText(value))
      .then((result) => {
        if (current() && result.status === "ran" && result.value.outcome === "shared") onClose();
      })
      .catch(() => {
        if (current()) Alert.alert("Could not share", "Please try again.");
      });
  };
  const openDestination = (source: string, fromSelection: boolean) => {
    if (!current() || !source.trim()) return;
    setDestinationDraft({ source, fromSelection });
    setMode("destination");
  };
  const askToTakeBack = (again: boolean) => {
    // The button that confirms can come up under the same finger.
    if (isSecondTap() || !current() || !turn) return;
    setAsk({ turn, again });
    setError("");
    setMode("undo");
  };
  const possible = busy || (!!ask && sameTurn(ask.turn, turn));
  const takeBack = ({ turn, again }: Ask) => {
    if (!current() || busy) return;
    setBusy(true);
    setError("");
    void onTakeBack(turn, again)
      .then(() => {
        if (current()) onClose();
      })
      .catch((e: unknown) => {
        if (!current()) return;
        setError(describeError(e));
        setBusy(false);
      });
  };
  const action = (
    label: string,
    icon: ComponentProps<typeof Ionicons>["name"],
    run: () => void,
    disabled = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => {
        actionHaptic();
        run();
      }}
      style={{
        minHeight: 52,
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        paddingHorizontal: 20,
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Ionicons name={icon} size={21} color={colors.accent} />
      <Text style={ui.text}>{label}</Text>
    </Pressable>
  );
  const title =
    mode === "destination"
      ? "Share destination"
      : mode === "select"
        ? "Select text"
        : mode === "undo"
          ? ask?.again
            ? "Try again?"
            : "Undo last turn?"
          : "Message";
  return (
    <Sheet
      visible={!!target}
      title={title}
      onClose={onClose}
      closeDisabled={busy}
      onBack={mode === "menu" || busy ? undefined : () => setMode("menu")}
    >
      {mode === "destination" && destinationDraft ? (
        <DestinationSharePanel
          draft={destinationDraft}
          isCurrent={current}
          onClose={onClose}
          onSelectFromMessage={() => {
            setDestinationDraft(null);
            setMode("select");
          }}
        />
      ) : mode === "undo" && ask ? (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20, gap: 14 }}>
          <Text style={ui.text}>
            {ask.again
              ? "Hermes gets your last message again and forgets everything it did after it."
              : "Hermes forgets your last message and everything after it. The text goes back to the message box."}
          </Text>
          {!!ask.turn.text.trim() && (
            <Text numberOfLines={4} style={[ui.text, { color: colors.accent }]}>
              {ask.turn.text.trim()}
            </Text>
          )}
          <Text style={ui.muted}>
            {ask.again
              ? "Files and other things that Hermes changed stay changed, so it may do a step twice."
              : `Files and other things that Hermes changed stay changed.${ask.turn.sendable ? "" : " Images do not come back: add them again."}`}
          </Text>
          {(!!error || !possible) && (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
              {error ||
                "Not possible now: this chat has just changed, Hermes is working in it, or it is not connected."}
            </Text>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            <Button
              label={busy ? "Asking Hermes…" : ask.again ? "Send again" : "Undo turn"}
              disabled={busy || !possible}
              onPress={singleTap(() => takeBack(ask))}
            />
            <Button
              label="Cancel"
              secondary
              disabled={busy}
              onPress={singleTap(() => setMode("menu"))}
            />
          </View>
        </ScrollView>
      ) : mode === "select" ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20, gap: 10 }}
        >
          <Text style={ui.muted}>Touch and hold to select the part you want to use.</Text>
          {/* Android disables selection for editable=false; a controlled value keeps the source unchanged. */}
          <TextInput
            accessibilityLabel="Message text to select"
            multiline
            value={content}
            showSoftInputOnFocus={false}
            onChangeText={() => {}}
            onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
            style={[ui.input, { minHeight: 100, maxHeight: 280, textAlignVertical: "top" }]}
          />
          {action(
            "Reply about selection",
            "chatbubble-ellipses-outline",
            () => quote(selection.start, selection.end),
            !selected.trim(),
          )}
          {action("Copy selection", "copy-outline", () => copy(selected), !selected.trim())}
          {action(
            "Share selection",
            "share-social-outline",
            () => share(selected),
            !selected.trim(),
          )}
          {action(
            "Share destination…",
            "navigate-outline",
            () => openDestination(selected, true),
            !selected.trim(),
          )}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 20 }}>
          {action(
            "Reply about this",
            "chatbubble-ellipses-outline",
            () => quote(0, content.length),
            !content.trim(),
          )}
          {action("Select text", "text-outline", () => setMode("select"), !content.trim())}
          {action("Copy", "copy-outline", () => copy(content), !content.trim())}
          {action("Share", "share-social-outline", () => share(content), !content.trim())}
          {action(
            "Share destination…",
            "navigate-outline",
            () => openDestination(content, false),
            !content.trim(),
          )}
          {target?.canRead &&
            action("Read aloud", "volume-medium-outline", () => {
              if (current()) {
                onClose();
                onRead(content);
              }
            })}
          {turn?.sendable && action("Try again…", "refresh-outline", () => askToTakeBack(true))}
          {turn && action("Undo last turn…", "arrow-undo-outline", () => askToTakeBack(false))}
        </ScrollView>
      )}
    </Sheet>
  );
}
