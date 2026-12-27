import { useEffect, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { appManager } from "../state";
import { colors } from "../theme";
import type { AgentRequest } from "./agentRequest";
import { questionAbout, takeWantToAsk } from "./requestQuestion";
import { describeError } from "./describeError";
import { holdTaps, singleTap } from "./tapGuard";
import { Button, ui } from "./UI";
import { useBack } from "./useBack";

/** A side question about an approval. It answers nothing: the request keeps waiting. */
export function AskAbout({
  sessionId,
  promptId,
  request,
  disabled,
}: {
  sessionId: string;
  promptId: string;
  request: AgentRequest;
  disabled: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [asked, setAsked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (takeWantToAsk(promptId)) setAsking(true);
  }, [promptId]);
  const close = () => {
    // The answers below move up.
    holdTaps();
    setAsking(false);
    setError(null);
  };
  useBack(asking, close);

  const send = async () => {
    setSending(true);
    setAsked(false);
    setError(null);
    try {
      await appManager.sendBtw(sessionId, questionAbout(request, question));
      close();
      setQuestion("");
      setAsked(true);
    } catch (reason) {
      setError(describeError(reason));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {asked && (
        <Text accessibilityLiveRegion="polite" style={ui.muted}>
          Asked. The answer appears above the message field. This request still waits for you.
        </Text>
      )}
      {asking ? (
        <View style={styles.form}>
          <TextInput
            accessibilityLabel="Your question about this request"
            value={question}
            onChangeText={setQuestion}
            placeholder="For example: why do you need this?"
            placeholderTextColor={colors.muted}
            editable={!sending}
            multiline
            autoFocus
            style={ui.input}
          />
          <Text style={styles.hint}>
            Your question allows and denies nothing. The request keeps waiting, and its time limit
            keeps running.
          </Text>
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          <View style={styles.buttons}>
            <Button
              label={sending ? "Sending…" : "Send question"}
              secondary
              disabled={disabled || sending || !question.trim()}
              onPress={singleTap(() => void send())}
            />
            <Button label="Cancel" secondary disabled={sending} onPress={singleTap(close)} />
          </View>
        </View>
      ) : (
        <Button
          label="Ask a question"
          about="About this request"
          secondary
          disabled={disabled}
          onPress={singleTap(() => setAsking(true))}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  form: { gap: 8 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  hint: { color: colors.muted, fontSize: 12 },
  error: { color: colors.danger, fontSize: 12.5, fontWeight: "600" },
});
