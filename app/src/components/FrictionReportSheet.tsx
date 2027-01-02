import { useEffect, useState } from "react";
import { Alert, Pressable, Text, TextInput, View } from "react-native";
import {
  MOBILE_MAX_FRICTION_NOTE_LENGTH,
  mobileTelemetry,
  type MobileFrictionCategory,
  type MobileScreenId,
} from "../state/mobileTelemetry";
import { colors, spacing } from "../theme";
import { Sheet } from "./Sheet";
import { Button, ui } from "./UI";

const CATEGORIES: ReadonlyArray<{ id: MobileFrictionCategory; label: string }> = [
  { id: "slow", label: "Slow" },
  { id: "too_many_taps", label: "Too many taps" },
  { id: "confusing", label: "Confusing" },
  { id: "broken", label: "Broken" },
  { id: "clutter", label: "Clutter" },
  { id: "voice", label: "Voice" },
  { id: "other", label: "Other" },
];

export function FrictionReportSheet({
  visible,
  screenId,
  onClose,
}: {
  visible: boolean;
  screenId: MobileScreenId;
  onClose: () => void;
}) {
  const [category, setCategory] = useState<MobileFrictionCategory>("confusing");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState(0);

  useEffect(() => {
    if (visible) {
      setBreadcrumbs(mobileTelemetry.getBreadcrumbCount());
      setNote("");
      setCategory("confusing");
    }
  }, [visible]);

  const handleSend = async () => {
    const trimmed = note.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const ok = await mobileTelemetry.submitFrictionNote({ screenId, category, note: trimmed });
      if (ok) {
        onClose();
      } else {
        Alert.alert(
          "Could not save note",
          "Make sure Self-improvement telemetry is turned on in Settings → About → Diagnostics.",
        );
      }
    } catch {
      Alert.alert("Could not save note", "Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet visible={visible} title="Report friction" onClose={onClose} closeDisabled={saving}>
      <View style={{ padding: spacing.page, gap: 12 }}>
        <Text style={ui.muted}>
          Screen: {screenId.replace(/_/g, " ")} · attaches {breadcrumbs} zero-PII breadcrumb{" "}
          {breadcrumbs === 1 ? "event" : "events"} from the last 30s. Kept local on your PC.
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {CATEGORIES.map((item) => {
            const active = category === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setCategory(item.id)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 999,
                  backgroundColor: active ? colors.accentSurface : colors.surface,
                  borderWidth: 1,
                  borderColor: active ? colors.accent : colors.border,
                }}
              >
                <Text style={{ color: active ? colors.accent : colors.text, fontSize: 13 }}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="What felt slow, clunky, or broken? (no private text)"
          placeholderTextColor={colors.muted}
          maxLength={MOBILE_MAX_FRICTION_NOTE_LENGTH}
          multiline
          style={{
            minHeight: 88,
            textAlignVertical: "top",
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 12,
            padding: 12,
            fontSize: 15,
          }}
        />
        <Text style={ui.muted}>
          {note.length}/{MOBILE_MAX_FRICTION_NOTE_LENGTH}
        </Text>
        <Button
          label={saving ? "Sending…" : "Send note"}
          disabled={saving || note.trim().length === 0}
          onPress={() => void handleSend()}
        />
      </View>
    </Sheet>
  );
}
