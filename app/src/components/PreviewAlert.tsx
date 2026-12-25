import { useEffect, useState } from "react";
import { Alert, Modal, Text, View } from "react-native";
import { Button, Card, ui } from "./UI";

type AlertArguments = Parameters<typeof Alert.alert>;
type AlertButton = NonNullable<AlertArguments[2]>[number];
interface Shown {
  title: AlertArguments[0];
  message: AlertArguments[1];
  buttons: readonly AlertButton[];
}

/** Shows Android's own dialogs in the browser preview, where `Alert.alert` does nothing. */
export function PreviewAlert() {
  const [alerts, setAlerts] = useState<Shown[]>([]);
  useEffect(() => {
    const original = Alert.alert;
    Alert.alert = (title, message, buttons) =>
      setAlerts((old) => [
        ...old,
        { title, message, buttons: buttons?.length ? buttons : [{ text: "OK" }] },
      ]);
    return () => {
      Alert.alert = original;
    };
  }, []);
  const [shown] = alerts;
  if (!shown) return null;
  const close = (button?: AlertButton) => {
    setAlerts((old) => old.slice(1));
    void button?.onPress?.();
  };
  return (
    <Modal transparent visible onRequestClose={() => close()}>
      <View
        style={{ flex: 1, justifyContent: "center", padding: 24, backgroundColor: "#000b" }}
        accessibilityRole="alert"
      >
        <Card>
          <Text accessibilityRole="header" style={[ui.text, { fontWeight: "700" }]}>
            {shown.title}
          </Text>
          {!!shown.message && <Text style={ui.text}>{shown.message}</Text>}
          {shown.buttons.map((button, index) => (
            <Button
              key={index}
              label={button.text ?? "OK"}
              secondary={button.style === "cancel"}
              onPress={() => close(button)}
            />
          ))}
        </Card>
      </View>
    </Modal>
  );
}
