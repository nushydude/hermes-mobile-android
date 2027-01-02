import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { appManager } from "../state";
import type { ModelNotice } from "../state/modelNotice";
import { colors } from "../theme";
import { visibleText } from "./agentText";
import { showError } from "./showError";
import { singleTap } from "./tapGuard";
import { Button, Card, ui } from "./UI";

/** Says what became of a model change that had to wait for the end of a turn. */
export function ModelNoticeCard({
  sessionId,
  notice,
  disabled,
}: {
  sessionId: string;
  notice: ModelNotice;
  disabled: boolean;
}) {
  const [sending, setSending] = useState(false);
  const { ask, text, detail, current, level } = notice;
  const change = async () => {
    setSending(true);
    try {
      const status = await appManager.confirmModelChange(sessionId, notice);
      if (status === "deferred")
        Alert.alert("Model change queued", "The model will change on the next turn.");
    } catch (error) {
      showError("Could not change model", error);
    } finally {
      setSending(false);
    }
  };
  return (
    <Card style={{ borderColor: colors.warning, borderWidth: 1 }}>
      <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
        <Text style={[ui.text, { fontWeight: "700" }]}>{visibleText(text)}</Text>
        <Text selectable style={ui.text}>
          {visibleText(detail)}
        </Text>
        {!!current && !ask && (
          <Text style={ui.muted}>{visibleText(`This chat still uses ${current}.`)}</Text>
        )}
        {!!level && <Text style={ui.text}>{visibleText(level)}</Text>}
      </View>
      <View style={[ui.row, { flexWrap: "wrap" }]}>
        {ask && (
          <Button
            label={sending ? "Changing…" : "Change model"}
            disabled={disabled || sending}
            onPress={singleTap(() => void change())}
          />
        )}
        <Button
          label={ask ? visibleText(`Keep ${current || "the current model"}`) : "Dismiss"}
          secondary
          disabled={sending}
          onPress={singleTap(() => appManager.dismissModelNotice(sessionId))}
        />
      </View>
    </Card>
  );
}
