import type { AccessibilityActionEvent, PressableProps } from "react-native";

/**
 * Opens something by a long press. React Native does not tell a screen reader that a view takes one,
 * so TalkBack gets it as an action: "double-tap and hold to <purpose>".
 */
export function longPress(
  purpose: string,
  open: () => void,
): Pick<PressableProps, "onLongPress" | "accessibilityActions" | "onAccessibilityAction"> {
  return {
    onLongPress: open,
    accessibilityActions: [{ name: "longpress", label: purpose }],
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === "longpress") open();
    },
  };
}
