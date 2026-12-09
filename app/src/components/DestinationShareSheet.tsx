import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import { Button, ui } from "./UI";
import { Sheet } from "./Sheet";
import { actionHaptic } from "./haptics";
import {
  DEFAULT_DESTINATION_FORMAT,
  analyzeDestinationSource,
  buildDestinationShare,
  createShareLaunchGate,
  type DestinationCandidate,
  type DestinationShareFormat,
} from "../components/destinationShare";
import { outboundShare, type OutboundShareAdapter } from "../sharing/outboundShare";

export type DestinationShareDraft = {
  source: string;
  fromSelection: boolean;
};

export function DestinationSharePanel({
  draft,
  isCurrent,
  onClose,
  onSelectFromMessage,
  adapter = outboundShare,
}: {
  draft: DestinationShareDraft;
  isCurrent: () => boolean;
  onClose: () => void;
  onSelectFromMessage?: () => void;
  adapter?: OutboundShareAdapter;
}) {
  const analysis = useMemo(
    () => analyzeDestinationSource(draft.source, draft.fromSelection),
    [draft.source, draft.fromSelection],
  );
  const [input, setInput] = useState(analysis.initialText);
  const [selectedCandidate, setSelectedCandidate] = useState<string | null>(
    analysis.candidates.length === 1 ? analysis.candidates[0].value : null,
  );
  const [format, setFormat] = useState<DestinationShareFormat>(DEFAULT_DESTINATION_FORMAT);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "muted" | "warning"; text: string } | null>(
    null,
  );

  const mountedRef = useRef(true);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const gateRef = useRef(createShareLaunchGate());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setInput(analysis.initialText);
    setSelectedCandidate(analysis.candidates.length === 1 ? analysis.candidates[0].value : null);
    setFormat(DEFAULT_DESTINATION_FORMAT);
    setBusy(false);
    setFeedback(null);
    gateRef.current.reset();
  }, [analysis]);

  const stillCurrent = () => mountedRef.current && draftRef.current === draft && isCurrent();
  const built = useMemo(() => buildDestinationShare(input, format), [input, format]);
  const requiresCandidateChoice = analysis.mode === "multiple_candidates" && !input.trim();

  const chooseCandidate = (candidate: DestinationCandidate) => {
    actionHaptic();
    setSelectedCandidate(candidate.value);
    setInput(candidate.value);
    setFeedback(null);
  };

  const runShare = () => {
    if (!built.ok || !stillCurrent()) return;
    const payload = built.payload;
    void (async () => {
      try {
        const result = await gateRef.current.run(stillCurrent, async () => {
          if (stillCurrent()) {
            setBusy(true);
            setFeedback(null);
          }
          try {
            return await adapter.shareText(payload, { dialogTitle: "Share destination" });
          } finally {
            if (stillCurrent()) setBusy(false);
          }
        });
        if (!stillCurrent()) return;
        if (result.status === "ran" && result.value.outcome === "shared") {
          onClose();
        }
      } catch {
        if (!stillCurrent()) return;
        setFeedback({
          tone: "warning",
          text: "Could not open Android’s share sheet. Try Copy or Open in Maps instead.",
        });
      }
    })();
  };

  const runCopy = () => {
    if (!built.ok || busy || !stillCurrent()) return;
    const payload = built.payload;
    void Clipboard.setStringAsync(payload)
      .then(() => {
        if (!stillCurrent()) return;
        setFeedback({ tone: "muted", text: "Copied exact preview to clipboard." });
      })
      .catch(() => {
        if (!stillCurrent()) return;
        setFeedback({ tone: "warning", text: "Could not copy. Please try again." });
      });
  };

  const runOpenMaps = () => {
    if (!built.ok || !built.openInMapsUrl || !stillCurrent()) return;
    const url = built.openInMapsUrl;
    void (async () => {
      try {
        const result = await gateRef.current.run(stillCurrent, async () => {
          if (stillCurrent()) {
            setBusy(true);
            setFeedback(null);
          }
          try {
            await adapter.openMapsUrl(url);
          } finally {
            if (stillCurrent()) setBusy(false);
          }
        });
        if (!stillCurrent()) return;
        if (result.status === "ran") {
          onClose();
        }
      } catch {
        if (!stillCurrent()) return;
        setFeedback({
          tone: "warning",
          text: "Could not open a maps app. Try Share or Copy instead.",
        });
      }
    })();
  };

  const formatOptions: Array<{ value: DestinationShareFormat; label: string }> = [
    { value: "map_link", label: "Map link" },
    { value: "address_text", label: "Address text" },
  ];

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20, gap: 12 }}
    >
      <Text style={ui.muted}>
        Review the destination before opening the share sheet. Choose Tesla or another app there—
        Hermes can’t confirm delivery to a vehicle.
      </Text>

      {!!analysis.notice && (
        <View
          style={{
            backgroundColor: colors.warningSurface,
            borderRadius: 12,
            padding: 12,
            gap: 8,
          }}
        >
          <Text style={{ color: colors.warning, fontSize: 13 }}>{analysis.notice}</Text>
          {analysis.mode === "manual_entry" && onSelectFromMessage && (
            <Button
              secondary
              label="Select from message"
              disabled={busy}
              onPress={() => {
                actionHaptic();
                onSelectFromMessage();
              }}
            />
          )}
        </View>
      )}

      {analysis.candidates.length > 1 && (
        <View style={{ gap: 6 }}>
          <Text style={ui.label}>Choose a location</Text>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Detected locations"
            style={{ gap: 6 }}
          >
            {analysis.candidates.map((candidate, index) => {
              const checked = selectedCandidate === candidate.value;
              const title = candidate.label
                ? `${candidate.label} (${candidate.value})`
                : candidate.value;
              return (
                <Pressable
                  key={`${candidate.kind}:${candidate.value}:${index}`}
                  accessibilityRole="radio"
                  accessibilityLabel={title}
                  accessibilityState={{ checked, disabled: busy }}
                  disabled={busy}
                  onPress={() => chooseCandidate(candidate)}
                  style={{
                    minHeight: 48,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    borderRadius: 12,
                    backgroundColor: checked ? colors.accentSurface : colors.raised,
                    borderWidth: 1,
                    borderColor: checked ? colors.accent : colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <Ionicons
                    name={checked ? "radio-button-on" : "radio-button-off"}
                    size={18}
                    color={checked ? colors.accent : colors.muted}
                  />
                  <View style={{ flex: 1 }}>
                    {!!candidate.label && (
                      <Text style={[ui.text, { fontWeight: "600" }]} numberOfLines={1}>
                        {candidate.label}
                      </Text>
                    )}
                    <Text style={candidate.label ? ui.muted : ui.text} numberOfLines={2}>
                      {candidate.value}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      <View style={{ gap: 6 }}>
        <Text style={ui.label}>Destination</Text>
        <TextInput
          accessibilityLabel="Destination to share"
          multiline
          editable={!busy}
          value={input}
          onChangeText={(next) => {
            setInput(next);
            if (selectedCandidate !== null && next.trim() !== selectedCandidate) {
              setSelectedCandidate(null);
            }
            setFeedback(null);
          }}
          placeholder="Address, coordinates, or public map link"
          placeholderTextColor={colors.muted}
          style={[ui.input, { minHeight: 72, maxHeight: 150, textAlignVertical: "top" }]}
        />
        {!draft.fromSelection && analysis.mode !== "manual_entry" && onSelectFromMessage && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Select different text from message"
            disabled={busy}
            onPress={() => {
              actionHaptic();
              onSelectFromMessage();
            }}
            style={{ minHeight: 48, justifyContent: "center", alignSelf: "flex-start" }}
          >
            <Text style={{ color: colors.accent, fontSize: 14, fontWeight: "600" }}>
              Select different text from message
            </Text>
          </Pressable>
        )}
      </View>

      {built.ok && !built.supportsFormatToggle ? (
        <Text style={ui.muted}>Public map link — shared as-is.</Text>
      ) : (
        <View style={{ gap: 6 }}>
          <Text style={ui.label}>Payload format</Text>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Payload format"
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
          >
            {formatOptions.map((option) => {
              const checked = format === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityLabel={option.label}
                  accessibilityState={{ checked, disabled: busy }}
                  disabled={busy}
                  onPress={() => {
                    actionHaptic();
                    setFormat(option.value);
                    setFeedback(null);
                  }}
                  style={{
                    minHeight: 48,
                    paddingHorizontal: 14,
                    borderRadius: 14,
                    backgroundColor: checked ? colors.accentSurface : colors.raised,
                    borderWidth: 1,
                    borderColor: checked ? colors.accent : colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Ionicons
                    name={checked ? "radio-button-on" : "radio-button-off"}
                    size={18}
                    color={checked ? colors.accent : colors.muted}
                  />
                  <Text style={[ui.text, { fontWeight: checked ? "700" : "500" }]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      <View style={{ gap: 6 }}>
        <Text style={ui.label}>Exact preview</Text>
        {built.ok ? (
          <View
            style={{
              backgroundColor: colors.raised,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 12,
              padding: 12,
            }}
          >
            <Text
              selectable
              testID="destination-share-preview"
              style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}
            >
              {built.payload}
            </Text>
          </View>
        ) : (
          <Text
            accessibilityLiveRegion="polite"
            testID="destination-share-error"
            style={{ color: colors.warning, fontSize: 13 }}
          >
            {requiresCandidateChoice
              ? "Choose one of the detected locations above, or enter a single destination."
              : built.error}
          </Text>
        )}
      </View>

      {!!feedback && (
        <Text
          accessibilityLiveRegion="polite"
          style={{
            color: feedback.tone === "warning" ? colors.warning : colors.accent,
            fontSize: 13,
          }}
        >
          {feedback.text}
        </Text>
      )}

      <View style={{ gap: 8, paddingTop: 4 }}>
        <Button
          label={busy ? "Opening share sheet…" : "Share"}
          disabled={!built.ok || busy}
          onPress={() => {
            actionHaptic();
            runShare();
          }}
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <View style={{ flexGrow: 1 }}>
            <Button
              secondary
              label="Copy"
              disabled={!built.ok || busy}
              onPress={() => {
                actionHaptic();
                runCopy();
              }}
            />
          </View>
          <View style={{ flexGrow: 1 }}>
            <Button
              secondary
              label="Open in Maps"
              disabled={!built.ok || !built.openInMapsUrl || busy}
              onPress={() => {
                actionHaptic();
                runOpenMaps();
              }}
            />
          </View>
          <View style={{ flexGrow: 1 }}>
            <Button
              secondary
              label="Cancel"
              disabled={busy}
              onPress={() => {
                actionHaptic();
                onClose();
              }}
            />
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

export function DestinationShareSheet({
  draft,
  isCurrent,
  onClose,
  onSelectFromMessage,
  adapter = outboundShare,
}: {
  draft: DestinationShareDraft | null;
  isCurrent: () => boolean;
  onClose: () => void;
  onSelectFromMessage?: () => void;
  adapter?: OutboundShareAdapter;
}) {
  return (
    <Sheet visible={!!draft} title="Share destination" onClose={onClose}>
      {draft && (
        <DestinationSharePanel
          draft={draft}
          isCurrent={isCurrent}
          onClose={onClose}
          onSelectFromMessage={onSelectFromMessage}
          adapter={adapter}
        />
      )}
    </Sheet>
  );
}
