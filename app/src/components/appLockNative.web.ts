import { createElement, useLayoutEffect, useRef, type ComponentRef } from "react";
import { View, type ViewProps } from "react-native";
import type { LockDevice } from "./appLock";

const params = new URLSearchParams(globalThis.location?.search ?? "");

/** A phone with a screen lock, in one scenario or with `&lock`. The browser test plays its owner. */
export const appLockNative: LockDevice | null =
  params.get("scenario") !== "lock" && !params.has("lock")
    ? null
    : {
        isSecure: () => true,
        uptime: () => Date.now(),
        hideInRecents: async () => {},
        coverDialogs: async () => {},
        ask: (title) =>
          new Promise((resolve) => {
            const answer = (event: Event) => resolve((event as CustomEvent<boolean>).detail);
            globalThis.addEventListener("hermes-fixture-lock-answer", answer, { once: true });
            globalThis.dispatchEvent(new CustomEvent("hermes-fixture-lock-ask", { detail: title }));
          }),
      };

export function CoveredView({ covered, ...props }: ViewProps & { covered: boolean }) {
  const view = useRef<ComponentRef<typeof View>>(null);
  useLayoutEffect(() => {
    (view.current as unknown as HTMLElement).inert = covered;
  }, [covered]);
  return createElement(View, { ref: view, ...props });
}
