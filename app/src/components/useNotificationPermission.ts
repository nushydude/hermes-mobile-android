import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  getNotificationPermission,
  openNotificationSettings,
  requestNotificationPermission,
} from "../notifications";
import { notificationPermissionState, type PermissionState } from "./notificationPermission";

/** Whether Android lets the app show notifications. It is read again when the owner comes back. */
export function useNotificationPermission() {
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [failed, setFailed] = useState(false);
  const live = useRef(false);

  const refresh = useCallback(async () => {
    const state = await getNotificationPermission().then(
      (result) => notificationPermissionState(result.authorizationStatus),
      () => null,
    );
    if (!live.current) return;
    setPermission(state);
    setFailed(state === null);
  }, []);

  useEffect(() => {
    live.current = true;
    void refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      live.current = false;
      subscription.remove();
    };
  }, [refresh]);

  /** Asks for the permission, or opens Android's settings when it cannot be asked for. */
  const change = useCallback(async () => {
    await (permission === "request" ? requestNotificationPermission() : openNotificationSettings());
    await refresh();
  }, [permission, refresh]);

  return { permission, failed, change };
}
