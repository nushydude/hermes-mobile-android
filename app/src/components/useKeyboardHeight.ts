import { useEffect, useState } from "react";
import { Keyboard } from "react-native";

/** The keyboard covers a part of the window, which keeps its size. */
export function useKeyboardHeight() {
  // The browser preview has no such measure.
  const [height, setHeight] = useState(() => Keyboard.metrics?.()?.height ?? 0);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) =>
      setHeight(event.endCoordinates.height),
    );
    const hidden = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return height;
}
