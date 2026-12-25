import { Alert } from "react-native";
import { describeError } from "./describeError";

export function showError(title: string, error: unknown, fallback?: string) {
  Alert.alert(title, describeError(error, fallback));
}
