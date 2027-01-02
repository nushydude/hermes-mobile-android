import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, BackHandler, Keyboard, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { isAppLockWanted, saveAppLockWanted } from "../preferences";
import { colors } from "../theme";
import { createAppLock } from "./appLock";
import { appLockNative, CoveredView } from "./appLockNative";
import { describeError } from "./describeError";
import { singleTap } from "./tapGuard";
import { Button, ui } from "./UI";
import { useBack } from "./useBack";

export const appLock = createAppLock(appLockNative, {
  wanted: isAppLockWanted,
  save: saveAppLockWanted,
});

/** Follows the app in and out of the background. Returns a function that stops it. */
export function watchAppLock(): () => void {
  appLock.start(AppState.currentState !== "background");
  const listener = AppState.addEventListener("change", (state) => {
    if (state === "active") appLock.returned();
    else if (state === "background") appLock.left();
  });
  return () => listener.remove();
}

const leaveApp = () => BackHandler.exitApp();
/** For Back in a window of its own, which must not close or answer what the lock covers. */
export const unlessLocked = (back: () => void) => () =>
  appLock.getView() === "open" ? back() : leaveApp();

function LockScreen({ locked }: { locked: boolean }) {
  const [error, setError] = useState("");
  useBack(true, leaveApp);
  useEffect(() => {
    if (locked) Keyboard.dismiss();
  }, [locked]);
  return (
    <View accessibilityViewIsModal style={styles.cover}>
      {locked && (
        <>
          <Ionicons name="lock-closed-outline" size={38} color={colors.accent} />
          <Text accessibilityRole="header" style={ui.heading}>
            Hermes is locked
          </Text>
          <Button
            label="Unlock"
            onPress={singleTap(() => {
              setError("");
              appLock.unlock().catch((e: unknown) => setError(describeError(e)));
            })}
          />
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              Android could not ask for your screen lock. {error}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const useLockView = () => useSyncExternalStore(appLock.subscribe, appLock.getView, appLock.getView);
export const useIsUnlocked = () => useLockView() === "open";

/**
 * Covers its children while the app is locked. They stay as they are, so that nothing typed is lost.
 * Every window needs its own, because a dialog is drawn above the rest of the app.
 */
export function AppLockCover({ children }: { children: ReactNode }) {
  const view = useLockView();
  const covered = view !== "open";
  return (
    <>
      <CoveredView
        covered={covered}
        importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
        aria-hidden={covered}
        style={styles.fill}
      >
        {children}
      </CoveredView>
      {covered && <LockScreen locked={view === "locked"} />}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  cover: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    padding: 24,
    backgroundColor: colors.bg,
  },
  error: { color: colors.danger, textAlign: "center" },
});
