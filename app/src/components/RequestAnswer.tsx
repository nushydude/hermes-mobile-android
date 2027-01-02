import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import {
  answerText,
  approvalChoices,
  requestChoices,
  type AgentRequest,
  type AnswerOutcome,
  type ApprovalChoice,
} from "./agentRequest";
import { visibleText } from "./agentText";
import { ApprovalContext } from "./ApprovalContext";
import type { CommandRiskNotice } from "./approvalRisk";
import { changeHead, type ApprovalChange } from "./approvalChange";
import { CommandRisk } from "./CommandRisk";
import { DiffView } from "./DiffView";
import { isSecondTap } from "./tapGuard";
import { TimeLeft } from "./TimeLeft";
import { Button, ui } from "./UI";
import { useBack } from "./useBack";
import { describeError } from "./describeError";

export interface LockClarifyOutcome {
  locked: boolean;
  expired: boolean;
  remaining?: number;
}

const MONO_FONT = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });
/** The request normally disappears within a moment of the answer. If it does not, allow another try. */
const SENT_MS = 5_000;

/**
 * What an agent asks for, and the controls that answer it. Chat and the Inbox both use this. Give it
 * a `key` that names the request, so an answer typed for one request cannot reach the next.
 */
export function RequestAnswer({
  sessionId,
  request,
  risk,
  disabled,
  onApprove,
  onAnswer,
  onLock,
}: {
  sessionId: string;
  request: AgentRequest;
  risk: CommandRiskNotice;
  /** The request cannot be answered now. */
  disabled: boolean;
  /** With the jobs to keep, when the request lists jobs. */
  onApprove: (choice: string, include?: number[]) => Promise<AnswerOutcome>;
  /** An empty answer skips the question. */
  onAnswer: (answer: string) => Promise<AnswerOutcome>;
  onLock?: (questionId: string, answer: string) => Promise<LockClarifyOutcome | void>;
}) {
  // The button that is being sent, or "sent" once Hermes accepted the answer.
  const [sending, setSending] = useState<string | null>(null);
  const [sent, setSent] = useState<AnswerOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A second tap can arrive before the disabled state is drawn.
  const busyRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const run: Controls["run"] = async (button, send) => {
    if (busyRef.current || disabled || isSecondTap()) return;
    busyRef.current = true;
    setSending(button);
    setError(null);
    let answered: AnswerOutcome | null = null;
    try {
      answered = await send();
    } catch (reason) {
      setError(describeError(reason));
    }
    setSending(null);
    setSent(answered);
    if (!answered) busyRef.current = false;
    else
      timer.current = setTimeout(() => {
        busyRef.current = false;
        setSent(null);
      }, SENT_MS);
  };
  const controls: Controls = {
    sending,
    disabled: disabled || !!sent || sending !== null,
    run,
    fail: setError,
  };

  return (
    <>
      <TimeLeft expiresAt={request.expiresAt} />
      {request.kind === "approval" ? (
        <Approval
          sessionId={sessionId}
          request={request}
          risk={risk}
          controls={controls}
          onApprove={onApprove}
        />
      ) : (request.questions?.length ?? 0) > 1 ? (
        <QuestionSet request={request} controls={controls} onAnswer={onAnswer} onLock={onLock} />
      ) : (
        <Question request={request} controls={controls} onAnswer={onAnswer} />
      )}
      {sent && (
        <Text accessibilityLiveRegion="polite" style={ui.muted}>
          {sent === "sent"
            ? "Sent. Waiting for Hermes to confirm."
            : "Hermes no longer needs an answer to this. It already had one, or stopped waiting."}
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </>
  );
}

interface Controls {
  sending: string | null;
  disabled: boolean;
  /** Runs once at a time. The function gives null when the request still needs an answer. */
  run: (button: string, send: () => Promise<AnswerOutcome | null>) => Promise<void>;
  fail: (message: string) => void;
}

function FileChange({
  change,
  command,
  risk,
}: {
  change: ApprovalChange;
  command?: string;
  risk: CommandRiskNotice;
}) {
  const head = changeHead(command);
  return (
    <>
      {!!head && (
        <Text selectable style={styles.commandText}>
          {visibleText(head)}
        </Text>
      )}
      {(!change.path || !head.includes(change.path)) && (
        <Text selectable style={ui.text}>
          <Text style={styles.factLabel}>File: </Text>
          {visibleText(change.path) || "Hermes did not name it"}
        </Text>
      )}
      {risk.badge ? (
        <CommandRisk risk={risk} />
      ) : (
        <Text style={styles.hint}>Not rated. Read the whole change before you allow it.</Text>
      )}
      {change.diff ? (
        <DiffView
          diff={visibleText(change.diff)}
          oneFile
          notice={
            change.partial
              ? "This change is long, so the middle is left out. Look at it on the PC before you allow it."
              : undefined
          }
        />
      ) : (
        <Text style={ui.text}>
          {change.lineEnds ? "Only the ends of lines change." : "The file stays the same."}
        </Text>
      )}
    </>
  );
}

function Approval({
  sessionId,
  request,
  risk,
  controls: { sending, disabled, run },
  onApprove,
}: {
  sessionId: string;
  request: AgentRequest;
  risk: CommandRiskNotice;
  controls: Controls;
  onApprove: (choice: string, include?: number[]) => Promise<AnswerOutcome>;
}) {
  const [confirming, setConfirming] = useState<ApprovalChoice | null>(null);
  useBack(!!confirming, () => setConfirming(null));
  const choices = approvalChoices(request.choices);
  const jobs = request.jobs ?? [];
  const [dropped, setDropped] = useState<number[]>([]);
  const kept = jobs.map(({ index }) => index).filter((index) => !dropped.includes(index));
  const send = ({ value }: ApprovalChoice) =>
    void run(value, () => onApprove(value, jobs.length && value !== "deny" ? kept : undefined));
  const button = (choice: ApprovalChoice, onPress: () => void) => (
    <Button
      key={choice.value}
      label={sending === choice.value ? "Sending…" : visibleText(choice.label)}
      // A high-risk command gets no answer that stands out.
      secondary={!choice.once || risk.level === "high"}
      disabled={disabled || (jobs.length > 0 && !kept.length && choice.value !== "deny")}
      onPress={onPress}
    />
  );
  return (
    <>
      {!!request.description && (
        <Text selectable style={ui.text}>
          {visibleText(request.description)}
        </Text>
      )}
      {request.change ? (
        <FileChange change={request.change} command={request.command} risk={risk} />
      ) : request.command ? (
        <View style={styles.command}>
          <CommandRisk risk={risk} />
          <Text selectable style={styles.commandText}>
            {visibleText(request.command)}
          </Text>
        </View>
      ) : (
        <>
          {!request.description && <Text style={ui.text}>Hermes needs your approval.</Text>}
          <CommandRisk risk={risk} />
        </>
      )}
      {jobs.map(({ index, name, summary }) => {
        const keep = !dropped.includes(index);
        return (
          <Pressable
            key={index}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: keep, disabled }}
            aria-checked={keep}
            accessibilityLabel={visibleText(`${name}. ${summary}`)}
            disabled={disabled}
            onPress={() =>
              setDropped((old) => (keep ? [...old, index] : old.filter((other) => other !== index)))
            }
            style={styles.job}
          >
            <Ionicons
              name={keep ? "checkbox" : "square-outline"}
              size={22}
              color={keep ? colors.accent : colors.muted}
            />
            <View style={{ flex: 1 }}>
              <Text style={ui.text}>{visibleText(name)}</Text>
              {!!summary && <Text style={ui.muted}>{visibleText(summary)}</Text>}
            </View>
          </Pressable>
        );
      })}
      {request.facts?.map(({ label, value }) => (
        <Text key={label} selectable style={ui.muted}>
          <Text style={styles.factLabel}>{label}: </Text>
          {visibleText(value)}
        </Text>
      ))}
      <ApprovalContext sessionId={sessionId} />
      {confirming ? (
        <View accessibilityLiveRegion="polite" style={styles.confirm}>
          <Text style={styles.confirmTitle}>
            {confirming.value === "always"
              ? "Always allow commands like this?"
              : "Send an answer that may be permanent?"}
          </Text>
          <Text style={ui.text}>
            {confirming.value === "always"
              ? "Hermes will stop asking before commands of this kind. This is permanent and is not limited to this chat. You cannot undo it from the phone."
              : "Hermes offers this answer, but the app does not know what it covers or how long it lasts."}
          </Text>
          <View style={styles.choices}>
            <Button
              label="Back"
              secondary
              disabled={disabled}
              onPress={() => {
                if (!isSecondTap()) setConfirming(null);
              }}
            />
            {button(confirming, () => send(confirming))}
          </View>
        </View>
      ) : (
        <>
          <View style={styles.choices}>
            {choices.map((choice) =>
              choice.permanent
                ? button({ ...choice, label: `${choice.label}…` }, () => {
                    if (!isSecondTap()) setConfirming(choice);
                  })
                : button(choice, () => send(choice)),
            )}
          </View>
          {choices.some(({ value }) => value === "session") && (
            <Text style={styles.hint}>
              “Allow for this chat” also covers later commands of this kind.
            </Text>
          )}
        </>
      )}
    </>
  );
}

function Question({
  request,
  controls: { sending, disabled, run },
  onAnswer,
}: {
  request: AgentRequest;
  controls: Controls;
  onAnswer: (answer: string) => Promise<AnswerOutcome>;
}) {
  const [answer, setAnswer] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const only = request.questions?.[0];
  const choices = requestChoices(request.choices?.length ? request.choices : only?.choices);
  const multiSelect = request.multiSelect ?? only?.multiSelect;
  const reply = answerText(multiSelect ? selected : [], answer);
  const send = (button: string, value: string) => void run(button, () => onAnswer(value));
  return (
    <>
      <Text selectable style={ui.text}>
        {visibleText(
          request.question || only?.question || request.description || "Hermes needs your input.",
        )}
      </Text>
      {choices.length > 0 && (
        <View style={styles.choices}>
          {choices.map(({ value, label }) => {
            const chosen = selected.includes(value);
            return (
              <Button
                key={value}
                label={sending === `choice:${value}` ? "Sending…" : visibleText(label)}
                chosen={multiSelect ? chosen : undefined}
                secondary={!chosen}
                disabled={disabled}
                onPress={() => {
                  if (!multiSelect) return send(`choice:${value}`, value);
                  setSelected((old) =>
                    chosen ? old.filter((other) => other !== value) : [...old, value],
                  );
                }}
              />
            );
          })}
        </View>
      )}
      <TextInput
        accessibilityLabel="Your answer"
        value={answer}
        onChangeText={setAnswer}
        placeholder="Type your answer"
        placeholderTextColor={colors.muted}
        editable={!disabled}
        style={ui.input}
      />
      <View style={styles.choices}>
        <Button
          label={sending === "answer" ? "Sending…" : "Answer"}
          disabled={disabled || !reply}
          onPress={() => send("answer", reply)}
        />
        <Button
          label={sending === "skip" ? "Sending…" : "Skip"}
          secondary
          disabled={disabled}
          onPress={() => send("skip", "")}
        />
      </View>
    </>
  );
}

function QuestionSet({
  request,
  controls: { sending, disabled, run, fail },
  onAnswer,
  onLock,
}: {
  request: AgentRequest;
  controls: Controls;
  onAnswer: (answer: string) => Promise<AnswerOutcome>;
  onLock?: (questionId: string, answer: string) => Promise<LockClarifyOutcome | void>;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // Only of questions that take several choices.
  const [picks, setPicks] = useState<Record<string, string[]>>({});
  const [lockedHere, setLockedHere] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const questions = (request.questions ?? []).map((question, index) => ({
    ...question,
    key: question.id ?? String(index),
  }));
  const combined = questions
    .map(({ key, question }) => {
      const value = [...(picks[key] ?? []), (answers[key] ?? "").trim()].filter(Boolean).join(", ");
      return value ? `${question}: ${value}` : "";
    })
    .filter(Boolean)
    .join("\n");
  const lock = (key: string, value: string) =>
    void run(`lock:${key}`, async () => {
      setFeedback(null);
      const outcome = await onLock!(key, value);
      if (!outcome) return null;
      if (outcome.expired) fail("This question prompt has expired and could not be locked.");
      else if (!outcome.locked)
        fail("Hermes did not lock this answer. Try again, or open the chat.");
      else {
        setLockedHere((old) => (old.includes(key) ? old : [...old, key]));
        const left = outcome.remaining;
        setFeedback(
          typeof left !== "number"
            ? "Answer locked."
            : left > 0
              ? `Answer locked · ${left} ${left === 1 ? "question" : "questions"} remaining`
              : "All questions locked.",
        );
      }
      return null;
    });
  return (
    <View style={styles.set}>
      {questions.map(({ key, id, question, choices, multiSelect, locked }, index) => {
        const value = answers[key] ?? "";
        const picked = picks[key] ?? [];
        const reply = answerText(picked, value);
        const isLocked = locked || lockedHere.includes(key);
        const setValue = (text: string) => setAnswers((old) => ({ ...old, [key]: text }));
        const options = requestChoices(choices);
        return (
          <View key={key} style={styles.question}>
            <View style={styles.questionHeader}>
              <Text style={styles.questionIndex}>Q{index + 1}</Text>
              <Text selectable style={styles.questionText}>
                {visibleText(question)}
              </Text>
              {isLocked && (
                <View style={styles.locked}>
                  <Ionicons name="lock-closed" size={11} color={colors.accent} />
                  <Text style={styles.lockedText}>Locked</Text>
                </View>
              )}
            </View>
            {options.length > 0 && !isLocked && (
              <View style={styles.choices}>
                {options.map((choice) => {
                  const chosen = multiSelect
                    ? picked.includes(choice.value)
                    : value === choice.value;
                  return (
                    <Button
                      key={choice.value}
                      label={visibleText(choice.label)}
                      chosen={multiSelect ? chosen : undefined}
                      secondary={!chosen}
                      disabled={disabled}
                      onPress={() => {
                        if (!multiSelect) return setValue(choice.value);
                        const next = chosen
                          ? picked.filter((other) => other !== choice.value)
                          : [...picked, choice.value];
                        setPicks((old) => ({ ...old, [key]: next }));
                      }}
                    />
                  );
                })}
              </View>
            )}
            {!isLocked && (
              <View style={styles.questionInputRow}>
                <TextInput
                  accessibilityLabel={`Answer for question ${index + 1}`}
                  value={value}
                  onChangeText={setValue}
                  placeholder="Your answer"
                  placeholderTextColor={colors.muted}
                  editable={!disabled}
                  style={[ui.input, styles.questionInput]}
                />
                {onLock && id && (
                  <Button
                    label={sending === `lock:${key}` ? "Locking…" : "Lock"}
                    secondary
                    disabled={disabled || !reply}
                    onPress={() => lock(key, reply)}
                  />
                )}
              </View>
            )}
          </View>
        );
      })}
      <Button
        label={sending === "answers" ? "Sending…" : "Submit answers"}
        disabled={disabled || !combined}
        onPress={() => void run("answers", () => onAnswer(combined))}
      />
      {!!feedback && <Text style={styles.feedback}>{feedback}</Text>}
    </View>
  );
}

const box = {
  backgroundColor: colors.bg,
  borderColor: colors.border,
  borderWidth: 1,
  borderRadius: 12,
  gap: 8,
} as const;
const styles = StyleSheet.create({
  command: { ...box, padding: 11 },
  commandText: { color: colors.text, fontFamily: MONO_FONT, fontSize: 13, lineHeight: 19 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  job: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  factLabel: { fontWeight: "700" },
  hint: { color: colors.muted, fontSize: 12 },
  confirm: { ...box, borderColor: colors.warning, padding: 11 },
  confirmTitle: { color: colors.warning, fontSize: 15, fontWeight: "700" },
  set: { gap: 10 },
  question: { ...box, padding: 10 },
  questionHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  questionIndex: { color: colors.lavender, fontSize: 12, fontWeight: "700" },
  questionText: { flex: 1, color: colors.text, fontSize: 13.5, fontWeight: "600" },
  questionInputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  questionInput: { flex: 1 },
  locked: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.accentSurface,
  },
  lockedText: { color: colors.accent, fontSize: 11, fontWeight: "700" },
  feedback: { color: colors.accent, fontSize: 12.5, fontWeight: "600" },
  error: { color: colors.danger, fontSize: 12.5, fontWeight: "600" },
});
