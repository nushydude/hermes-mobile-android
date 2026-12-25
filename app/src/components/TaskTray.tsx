import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { TaskProjection, TaskStatus } from "../state/taskProjection";
import { colors } from "../theme";
import { Sheet } from "./Sheet";
import { Button, ui } from "./UI";
import { describeError } from "./describeError";

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

type TailState = {
  scope: string;
  id: string;
  open: boolean;
  loading: boolean;
  text: string | null;
  error: string | null;
};

type SteerState = {
  scope: string;
  id: string;
  draft: string;
  busy: boolean;
  error: string | null;
};

const labels: Record<TaskStatus, string> = {
  running: "Running",
  needs_you: "Needs you",
  complete: "Complete",
  failed: "Failed",
  interrupted: "Interrupted",
  unknown: "Unknown",
  cancel_requested: "Cancel requested",
};

/** All callbacks are scoped by the caller to the current origin and parent session. */
export function TaskTray({
  visible,
  scope,
  tasks,
  refreshing,
  error,
  result,
  onClose,
  onRefresh,
  onSelect,
  onInterrupt,
  onSteer,
  onTail,
}: {
  visible: boolean;
  scope: string;
  tasks: TaskProjection[];
  refreshing: boolean;
  error: string | null;
  result: { id: string; text: string; loading: boolean; error: string | null } | null;
  onClose: () => void;
  onRefresh: () => void;
  onSelect: (id: string) => void;
  onInterrupt: (id: string) => void;
  onSteer?: (id: string, text: string) => Promise<void>;
  onTail?: (id: string) => Promise<string>;
}) {
  const [selection, setSelection] = useState<{ scope: string; id: string } | null>(null);
  const [confirmation, setConfirmation] = useState<{ scope: string; id: string } | null>(null);
  const [tail, setTail] = useState<TailState | null>(null);
  const [steer, setSteer] = useState<SteerState | null>(null);

  const selected = visible && selection?.scope === scope ? selection.id : null;
  const confirm = visible && confirmation?.scope === scope ? confirmation.id : null;
  const task = tasks.find((item) => item.id === selected);
  const displayedResult = result?.id === selected ? result : null;
  const displayedTail =
    tail && visible && tail.scope === scope && tail.id === selected ? tail : null;
  const displayedSteer =
    steer && visible && steer.scope === scope && steer.id === selected ? steer : null;

  const activeContextRef = useRef({ visible, scope, selected });
  activeContextRef.current = { visible, scope, selected };
  const tailSeqRef = useRef(0);
  const steerSeqRef = useRef(0);

  useEffect(() => {
    tailSeqRef.current += 1;
    steerSeqRef.current += 1;
    setTail(null);
    setSteer(null);
  }, [visible, scope, selected]);

  useEffect(() => {
    return () => {
      tailSeqRef.current += 1;
      steerSeqRef.current += 1;
    };
  }, []);

  async function loadTail(taskId: string) {
    if (!onTail) return;
    const reqScope = scope;
    const seq = ++tailSeqRef.current;
    setTail((prev) => ({
      scope: reqScope,
      id: taskId,
      open: true,
      loading: true,
      error: null,
      text: prev && prev.scope === reqScope && prev.id === taskId ? prev.text : null,
    }));
    try {
      const text = await onTail(taskId);
      if (tailSeqRef.current !== seq) return;
      const cur = activeContextRef.current;
      if (!cur.visible || cur.scope !== reqScope || cur.selected !== taskId) return;
      setTail({
        scope: reqScope,
        id: taskId,
        open: true,
        loading: false,
        error: null,
        text,
      });
    } catch (err) {
      if (tailSeqRef.current !== seq) return;
      const cur = activeContextRef.current;
      if (!cur.visible || cur.scope !== reqScope || cur.selected !== taskId) return;
      setTail((prev) => ({
        scope: reqScope,
        id: taskId,
        open: true,
        loading: false,
        error: describeError(err, "Could not load live tail."),
        text: prev && prev.scope === reqScope && prev.id === taskId ? prev.text : null,
      }));
    }
  }

  const steerDraft = displayedSteer?.draft ?? "";
  const steerBusy = displayedSteer?.busy ?? false;
  const steerError = displayedSteer?.error ?? null;

  async function submitSteer(taskId: string) {
    if (!onSteer) return;
    const trimmed = steerDraft.trim();
    if (!trimmed || steerBusy) return;
    const reqScope = scope;
    const seq = ++steerSeqRef.current;
    setSteer({
      scope: reqScope,
      id: taskId,
      draft: steerDraft,
      busy: true,
      error: null,
    });
    try {
      await onSteer(taskId, trimmed);
      if (steerSeqRef.current !== seq) return;
      const cur = activeContextRef.current;
      if (!cur.visible || cur.scope !== reqScope || cur.selected !== taskId) return;
      setSteer({
        scope: reqScope,
        id: taskId,
        draft: "",
        busy: false,
        error: null,
      });
    } catch (err) {
      if (steerSeqRef.current !== seq) return;
      const cur = activeContextRef.current;
      if (!cur.visible || cur.scope !== reqScope || cur.selected !== taskId) return;
      setSteer((prev) => ({
        scope: reqScope,
        id: taskId,
        draft: prev && prev.scope === reqScope && prev.id === taskId ? prev.draft : steerDraft,
        busy: false,
        error: describeError(err, "Could not steer subagent."),
      }));
    }
  }

  return (
    <Sheet
      visible={visible}
      title="Background tasks"
      onBack={confirm ? () => setConfirmation(null) : undefined}
      onClose={() => {
        tailSeqRef.current += 1;
        steerSeqRef.current += 1;
        setSelection(null);
        setConfirmation(null);
        setTail(null);
        setSteer(null);
        onClose();
      }}
    >
      <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
        <Text style={ui.muted}>
          Tasks observed in this conversation. Refresh checks the current connection; older tasks
          may be unavailable.
        </Text>
        <Button
          label={refreshing ? "Refreshing…" : "Refresh"}
          secondary
          disabled={refreshing}
          onPress={onRefresh}
        />
        {error ? (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {error}
          </Text>
        ) : null}
        {!tasks.length && !refreshing ? (
          <Text style={ui.muted}>No tasks observed in this conversation yet.</Text>
        ) : null}
        {tasks.map((item) => {
          const lastTool = (item as { lastTool?: string | null }).lastTool?.trim();
          const lastThinking = (item as { lastThinking?: string | null }).lastThinking?.trim();
          const preview = lastTool ? `Tool: ${lastTool}` : lastThinking ? lastThinking : null;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`${item.goal}, ${labels[item.status]}`}
              onPress={() => {
                if (selected !== item.id) {
                  tailSeqRef.current += 1;
                  steerSeqRef.current += 1;
                  setTail(null);
                  setSteer(null);
                }
                setSelection({ scope, id: item.id });
                setConfirmation(null);
                onSelect(item.id);
              }}
              style={{
                backgroundColor: colors.raised,
                borderRadius: 16,
                padding: 14,
                gap: 5,
                borderWidth: selected === item.id ? 1 : 0,
                borderColor: colors.accent,
              }}
            >
              <Text style={[ui.text, { fontWeight: "700" }]}>{item.goal}</Text>
              <Text
                style={{
                  color: item.status === "failed" ? colors.danger : colors.accent,
                  fontSize: 13,
                }}
              >
                {labels[item.status]}
              </Text>
              {preview ? (
                <Text style={[ui.muted, { fontSize: 12 }]} numberOfLines={1} ellipsizeMode="tail">
                  {preview}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
        {task ? (
          <View style={{ gap: 10, paddingTop: 8 }}>
            <Text accessibilityRole="header" style={[ui.heading, { fontSize: 18 }]}>
              Task result
            </Text>
            {task.summary ? <Text style={ui.text}>{task.summary}</Text> : null}
            {displayedResult?.loading ? <Text style={ui.muted}>Loading transcript…</Text> : null}
            {displayedResult?.error ? (
              <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                {displayedResult.error}
              </Text>
            ) : null}
            {displayedResult?.text ? (
              <Text selectable style={ui.text}>
                {displayedResult.text}
              </Text>
            ) : null}
            {!displayedResult?.loading &&
            !displayedResult?.text &&
            !displayedResult?.error &&
            !task.summary ? (
              <Text style={ui.muted}>No result available yet.</Text>
            ) : null}
            {onTail ? (
              displayedTail?.open ? (
                <View style={{ gap: 8 }}>
                  <View style={[ui.row, { justifyContent: "space-between" }]}>
                    <Text style={ui.label}>Live tail (16 KB)</Text>
                    <Button
                      label="Refresh tail"
                      secondary
                      disabled={displayedTail.loading}
                      onPress={() => void loadTail(task.id)}
                    />
                  </View>
                  <ScrollView
                    nestedScrollEnabled
                    style={{
                      backgroundColor: colors.raised,
                      borderColor: colors.border,
                      borderWidth: 1,
                      borderRadius: 12,
                      maxHeight: 220,
                    }}
                    contentContainerStyle={{ padding: 12, gap: 6 }}
                  >
                    {displayedTail.loading && !displayedTail.text ? (
                      <Text style={ui.muted}>Loading live tail…</Text>
                    ) : null}
                    {displayedTail.error ? (
                      <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                        {displayedTail.error}
                      </Text>
                    ) : null}
                    {displayedTail.text ? (
                      <Text
                        selectable
                        style={{
                          color: colors.text,
                          fontFamily: MONO_FONT,
                          fontSize: 12,
                          lineHeight: 17,
                        }}
                      >
                        {displayedTail.text}
                      </Text>
                    ) : null}
                    {!displayedTail.loading && !displayedTail.error && !displayedTail.text ? (
                      <Text style={ui.muted}>No tail output yet.</Text>
                    ) : null}
                  </ScrollView>
                </View>
              ) : (
                <Button
                  label="Live tail (16 KB)"
                  secondary
                  onPress={() => void loadTail(task.id)}
                />
              )
            ) : null}
            {task.status === "running" && onSteer ? (
              <View style={{ gap: 6 }}>
                <Text style={ui.label}>Steer subagent</Text>
                <View style={ui.row}>
                  <TextInput
                    accessibilityLabel="Steer subagent"
                    value={steerDraft}
                    onChangeText={(value) =>
                      setSteer({ scope, id: task.id, draft: value, busy: false, error: null })
                    }
                    placeholder="Nudge this subagent…"
                    placeholderTextColor={colors.muted}
                    editable={!steerBusy}
                    returnKeyType="send"
                    onSubmitEditing={() => void submitSteer(task.id)}
                    style={[ui.input, { flex: 1, minHeight: 48 }]}
                  />
                  <Button
                    label={steerBusy ? "Steering…" : "Steer"}
                    disabled={steerBusy || !steerDraft.trim()}
                    onPress={() => void submitSteer(task.id)}
                  />
                </View>
                {steerError ? (
                  <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                    {steerError}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {task.status === "running" && confirm !== task.id ? (
              <Button
                label="Stop this task"
                secondary
                onPress={() => setConfirmation({ scope, id: task.id })}
              />
            ) : null}
            {task.status === "running" && confirm === task.id ? (
              <View style={{ gap: 8 }}>
                <Text style={ui.text}>
                  Request this task to stop? The task may still finish before the request takes
                  effect.
                </Text>
                <Button
                  label="Request stop"
                  onPress={() => {
                    const id = task.id;
                    setConfirmation(null);
                    onInterrupt(id);
                  }}
                />
                <Button label="Keep running" secondary onPress={() => setConfirmation(null)} />
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
