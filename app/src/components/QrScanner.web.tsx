import { useEffect, useRef } from "react";
import { Text } from "react-native";
import { Button, ui } from "./UI";

export const allowCamera = async () => true;

/** The browser test plays the camera, with the text of a code. */
export function QrScanner({
  onCode,
  onCancel,
}: {
  onCode: (data: string) => void;
  onFail: () => void;
  onCancel: () => void;
}) {
  const latest = useRef(onCode);
  useEffect(() => {
    latest.current = onCode;
  });
  useEffect(() => {
    const scan = (event: Event) => latest.current((event as CustomEvent<string>).detail);
    globalThis.addEventListener("hermes-fixture-scan", scan, { once: true });
    return () => globalThis.removeEventListener("hermes-fixture-scan", scan);
  }, []);
  return (
    <>
      <Text style={ui.muted}>The preview has no camera.</Text>
      <Button label="Cancel scan" secondary onPress={onCancel} />
    </>
  );
}
