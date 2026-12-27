import {
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type RefObject,
} from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useBackgroundAudio } from "../preferences";
import { colors } from "../theme";
import { useScreenOn } from "./screenAwake";
import type { SpeechLease } from "./speechOwner";
import { ui } from "./UI";
import type { VoicePlayback } from "./voicePlayback";

const status = {
  preparing: "Preparing reply audio",
  playing: "Reading reply aloud",
  paused: "Reply audio paused",
};
type ButtonRef = ComponentRef<typeof Pressable>;

function AudioButton({
  label,
  icon,
  onPress,
  onAccessibilityActivate,
  fallbackFocus,
}: {
  label: string;
  icon: "play" | "pause" | "stop";
  onPress: () => void;
  onAccessibilityActivate?: () => void;
  fallbackFocus: RefObject<ButtonRef | null>;
}) {
  const [focused, setFocused] = useState(false);
  const buttonRef = useRef<ButtonRef>(null);
  const attach = useCallback(
    (button: ButtonRef | null) => {
      if (Platform.OS !== "web") return;
      if (!button && Object.is(document.activeElement, buttonRef.current)) {
        fallbackFocus.current?.focus();
      }
      buttonRef.current = button;
    },
    [fallbackFocus],
  );
  return (
    <Pressable
      ref={attach}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityActions={onAccessibilityActivate ? [{ name: "activate" }] : undefined}
      onAccessibilityAction={
        onAccessibilityActivate
          ? ({ nativeEvent }) => {
              if (nativeEvent.actionName === "activate") onAccessibilityActivate();
            }
          : undefined
      }
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [styles.target, (focused || pressed) && styles.highlight]}
    >
      <Ionicons name={icon} size={18} color={colors.accent} aria-hidden />
    </Pressable>
  );
}

export function TypedReplyAudio({
  playback,
  leaseRef,
  fallbackFocus,
}: {
  playback: VoicePlayback;
  leaseRef: RefObject<SpeechLease | null>;
  fallbackFocus: RefObject<ButtonRef | null>;
}) {
  const snapshot = useSyncExternalStore(
    playback.subscribe,
    () => {
      const s = playback.getState();
      return `${s.phase}:${s.part}`;
    },
    () => {
      const s = playback.getState();
      return `${s.phase}:${s.part}`;
    },
  );
  const [phase, partStr] = snapshot.split(":") as [
    ReturnType<VoicePlayback["getState"]>["phase"],
    string,
  ];
  const part = Number(partStr);
  const lease = leaseRef.current;
  // Reading goes on with the screen off when the owner chose that.
  const readsWithScreenOff = useBackgroundAudio();
  useScreenOn(
    !readsWithScreenOff && !!lease?.owns() && (phase === "preparing" || phase === "playing"),
  );
  // Only a voice conversation has a program that waits for more.
  if (!lease?.owns() || phase === "idle" || phase === "error" || phase === "waiting") return null;

  const stop = () => {
    if (leaseRef.current !== lease) return false;
    leaseRef.current = null;
    lease.release();
    return true;
  };

  return (
    <View testID="typed-reply-audio" style={styles.row}>
      <Text
        accessibilityLiveRegion={part === 0 || phase === "paused" ? "polite" : "none"}
        style={[ui.muted, styles.status]}
      >
        {status[phase]}
      </Text>
      {phase === "preparing" ? (
        <View style={styles.target} />
      ) : (
        <AudioButton
          label={phase === "paused" ? "Resume reply audio" : "Pause reply audio"}
          icon={phase === "paused" ? "play" : "pause"}
          onPress={lease.toggle}
          fallbackFocus={fallbackFocus}
        />
      )}
      <AudioButton
        label="Stop reply audio"
        icon="stop"
        onPress={stop}
        onAccessibilityActivate={
          Platform.OS === "android"
            ? () => {
                if (!stop()) return;
                const target = fallbackFocus.current;
                // Move TalkBack focus after the strip is removed, without focusing the input.
                requestAnimationFrame(() => {
                  if (target && fallbackFocus.current === target && !leaseRef.current) {
                    AccessibilityInfo.sendAccessibilityEvent(target, "focus");
                  }
                });
              }
            : undefined
        }
        fallbackFocus={fallbackFocus}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 8,
  },
  status: { flex: 1, minWidth: 0, marginRight: 8 },
  target: {
    width: 48,
    height: 48,
    flexShrink: 0,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  highlight: { backgroundColor: colors.raised },
});
