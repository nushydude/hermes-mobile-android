import { Alert, Platform } from "react-native";
import { describeError } from "./describeError";

export function showError(title: string, error: unknown, fallback?: string) {
  const text = describeError(error, fallback);
  // The browser preview has no Android dialog.
  if (Platform.OS === "web") globalThis.alert?.(`${title}\n\n${text}`);
  else Alert.alert(title, text);
}
