import { useEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";
import { addBackStep, nextOrder, pressBack } from "./backStack";

let listening = false;

/** While `open`, Android Back runs `close`, unless something that opened later is still open. */
export function useBack(open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  // Counted while drawing, because a screen draws before what it contains. Effects run the other way.
  const order = useRef(0);
  if (!open) order.current = 0;
  else if (!order.current) order.current = nextOrder();
  useEffect(() => {
    if (!open) return;
    if (!listening && Platform.OS !== "web") {
      listening = true;
      BackHandler.addEventListener("hardwareBackPress", pressBack);
    }
    return addBackStep({ order: order.current, close: () => latest.current() });
  }, [open]);
}
