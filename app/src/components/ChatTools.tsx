import type { ComponentProps } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import { actionHaptic } from "./haptics";
import { typesInLittleSpace } from "./typingSpace";
import { useKeyboardHeight } from "./useKeyboardHeight";

/** The buttons below the title of a chat. */
export function ChatTools({
  usage,
  onChanges,
  onContext,
}: {
  usage: string;
  onChanges: () => void;
  onContext: () => void;
}) {
  const { height, fontScale } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  if (typesInLittleSpace(height, keyboard, fontScale)) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Tool
        name="Changes"
        label="Changes"
        icon="git-compare-outline"
        tint={colors.accent}
        onPress={onChanges}
      />
      <Tool
        name={`Context X-Ray${usage && `, ${usage}`}`}
        label={usage ? `Context · ${usage}` : "Context"}
        icon="pie-chart-outline"
        tint={colors.lavender}
        onPress={onContext}
      />
    </View>
  );
}

function Tool({
  name,
  label,
  icon,
  tint,
  onPress,
}: {
  name: string;
  label: string;
  icon: ComponentProps<typeof Ionicons>["name"];
  tint: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      onPress={() => {
        actionHaptic();
        onPress();
      }}
      style={{ minHeight: 48, justifyContent: "center", flexShrink: 1 }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: 36,
          paddingHorizontal: 12,
          borderRadius: 18,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
        }}
      >
        <Ionicons name={icon} size={15} color={tint} />
        <Text
          numberOfLines={1}
          style={{ color: colors.text, fontSize: 13, fontWeight: "600", flexShrink: 1 }}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}
