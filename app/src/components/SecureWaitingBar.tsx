import { useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { useAppStore } from "../state";
import { colors } from "../theme";
import { describeSecureRequest } from "./secureRequest";
import { singleTap } from "./tapGuard";
import { Button, ui } from "./UI";

/** The password request that the owner put aside to look around. Hermes goes on waiting for it. */
let aside: number | null = null;
const listeners = new Set<() => void>();
export function setSecureAside(id: number | null) {
  aside = id;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const useSecureAside = () => useSyncExternalStore(subscribe, () => aside);

/** Stands for that request on every screen and sheet, because a sheet hides what is behind it. */
export function SecureWaitingBar() {
  const request = useAppStore((s) => s.secureRequest);
  const waiting = useAppStore((s) => s.secureWaiting);
  const id = useSecureAside();
  if (!request || request.id !== id) return null;
  return (
    <View
      style={[
        ui.row,
        { paddingHorizontal: 16, paddingVertical: 6, backgroundColor: colors.warningSurface },
      ]}
    >
      <Text accessibilityLiveRegion="polite" style={[ui.text, { flex: 1, color: colors.warning }]}>
        {describeSecureRequest(request).heading}
        {waiting > 0 && `, ${waiting} more waiting`}
      </Text>
      <Button label="Answer" onPress={singleTap(() => setSecureAside(null))} />
    </View>
  );
}
