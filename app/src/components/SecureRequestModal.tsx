import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { appManager, useAppStore } from "../state";
import type { SecureRequest } from "../types";
import { colors } from "../theme";
import { AppLockCover, unlessLocked, useIsUnlocked } from "./AppLockCover";
import { describeSecureRequest, secureRequestChat } from "./secureRequest";
import { ErrorBoundary } from "./ErrorBoundary";
import { Button, Card, ui } from "./UI";

const mono = Platform.select({ ios: "Menlo", default: "monospace" });

/** A tap or key press meant for the previous form can still arrive this long after a change. */
const SETTLE_MS = 500;
/** How long a withdrawn request still explains the next one. */
const WITHDRAWN_MS = 30_000;

/** Asks for the password, secret or code that an agent on the PC is waiting for. */
export function SecureRequestModal() {
  const request = useAppStore((s) => s.secureRequest);
  const [answered, setAnswered] = useState<number | null>(null);
  const [last, setLast] = useState<{ id: number; afterWithdrawal: boolean } | null>(null);
  if (request && request.id !== last?.id)
    setLast({ id: request.id, afterWithdrawal: !!last && last.id !== answered });
  useEffect(() => {
    if (request) return;
    const timer = setTimeout(() => setLast(null), WITHDRAWN_MS);
    return () => clearTimeout(timer);
  }, [request]);
  if (!request) return null;
  const answer = (value: string | null) => {
    setAnswered(request.id);
    if (value === null) appManager.declineSecret(request);
    else appManager.answerSecret(request, value);
  };
  return (
    <ErrorBoundary
      name="A password or code request"
      resetKey={request.id}
      leave={{ label: "Decline", onPress: () => answer(null) }}
    >
      <SecurePrompt request={request} afterWithdrawal={!!last?.afterWithdrawal} onAnswer={answer} />
    </ErrorBoundary>
  );
}

function SecurePrompt({
  request,
  afterWithdrawal,
  onAnswer,
}: {
  request: SecureRequest;
  /** The gateway took back the previous request, perhaps while the owner was typing. */
  afterWithdrawal: boolean;
  /** Null declines. */
  onAnswer: (value: string | null) => void;
}) {
  // Android opens the keyboard only for a field focused after the window is shown.
  const [shown, setShown] = useState(false);
  const [readyId, setReadyId] = useState<number | null>(null);
  const ready = readyId === request.id;
  const unlocked = useIsUnlocked();
  useEffect(() => {
    const timer = setTimeout(() => setReadyId(request.id), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [request.id]);
  return (
    <Modal
      visible
      transparent
      animationType="slide"
      onShow={() => setShown(true)}
      onRequestClose={unlessLocked(() => {
        if (ready) onAnswer(null);
      })}
    >
      <AppLockCover>
        <KeyboardAvoidingView
          behavior="padding"
          style={{ flex: 1, justifyContent: "center", padding: 24, backgroundColor: "#000b" }}
        >
          {/* A new key gives each request an empty field. */}
          <SecureForm
            key={request.id}
            request={request}
            // Keys meant for a withdrawn request must not land in this one.
            focus={shown && unlocked && !afterWithdrawal}
            afterWithdrawal={afterWithdrawal}
            ready={ready}
            onAnswer={onAnswer}
          />
        </KeyboardAvoidingView>
      </AppLockCover>
    </Modal>
  );
}

function SecureForm({
  request,
  focus,
  afterWithdrawal,
  ready,
  onAnswer,
}: {
  request: SecureRequest;
  focus: boolean;
  afterWithdrawal: boolean;
  ready: boolean;
  onAnswer: (value: string | null) => void;
}) {
  const [value, setValue] = useState("");
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const waiting = useAppStore((s) => s.secureWaiting);
  const chat = useAppStore((s) => secureRequestChat(request, s));
  const { heading, details, field } = describeSecureRequest(request);
  const isCode = request.method === "vault.code";
  useEffect(() => {
    if (focus) input.current?.focus();
  }, [focus]);
  return (
    <Card style={{ flexShrink: 1 }}>
      <Text accessibilityRole="header" style={[ui.text, { fontWeight: "700" }]}>
        {heading}
      </Text>
      {waiting > 0 && <Text style={ui.muted}>{`${waiting} more waiting`}</Text>}
      {afterWithdrawal && (
        <Text accessibilityLiveRegion="assertive" style={{ color: colors.warning }}>
          The earlier request was withdrawn. Check this one before you answer.
        </Text>
      )}
      <ScrollView
        persistentScrollbar
        style={{ flexGrow: 0, flexShrink: 1 }}
        contentContainerStyle={{ gap: 9 }}
      >
        <Detail label="Chat" value={chat} />
        {details.map((detail) => (
          <Detail key={detail.label} {...detail} />
        ))}
      </ScrollView>
      <TextInput
        ref={input}
        accessibilityLabel={`${heading} for ${chat}`}
        placeholder={field}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={isCode ? "one-time-code" : "off"}
        secureTextEntry={!isCode}
        value={value}
        onChangeText={setValue}
        style={ui.input}
      />
      {isCode && (
        <Button
          label="Paste code"
          secondary
          onPress={() => {
            void Clipboard.getStringAsync()
              .then((clip) => {
                if (clip.trim()) setValue(clip.trim());
              })
              .catch(() => {});
          }}
        />
      )}
      <Button label="Submit" disabled={!value || !ready} onPress={() => onAnswer(value)} />
      <Button label="Decline" secondary disabled={!ready} onPress={() => onAnswer(null)} />
    </Card>
  );
}

/** The bar shows where the agent's text starts and ends, so it cannot pass for another row. */
function Detail({ label, value, code }: { label: string; value: string; code?: boolean }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={ui.label}>{label}</Text>
      <View style={{ paddingLeft: 9, borderLeftWidth: 2, borderLeftColor: colors.muted }}>
        <Text style={[ui.text, code && { fontFamily: mono, fontSize: 13 }]}>{value}</Text>
      </View>
    </View>
  );
}
