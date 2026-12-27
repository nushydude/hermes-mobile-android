import { useRef } from "react";
import { Camera, CameraView } from "expo-camera";
import { Button } from "./UI";

/** Asks for the camera when the app may not use it yet. False when the owner refuses. */
export const allowCamera = async () => (await Camera.requestCameraPermissionsAsync()).granted;

/** Reads one QR code. The parent takes it off the screen then. */
export function QrScanner({
  onCode,
  onFail,
  onCancel,
}: {
  onCode: (data: string) => void;
  onFail: () => void;
  onCancel: () => void;
}) {
  // The camera reports the same code many times a second.
  const read = useRef(false);
  return (
    <>
      <CameraView
        style={{ height: 250, borderRadius: 12, overflow: "hidden" }}
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onMountError={onFail}
        onBarcodeScanned={({ data }) => {
          if (read.current) return;
          read.current = true;
          onCode(data);
        }}
      />
      <Button label="Cancel scan" secondary onPress={onCancel} />
    </>
  );
}
