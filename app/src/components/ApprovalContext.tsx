import { useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { appManager, useAppStore } from "../state";
import { colors } from "../theme";
import { visibleText } from "./agentText";
import { CHECK_FAILED, checkSummary, type CheckSummary } from "./checkResult";
import { workspaceName } from "./selections";
import { holdTaps } from "./tapGuard";
import { ui } from "./UI";

/** Which project and model a request comes from, and how the last check of the project ended. */
export function ApprovalContext({ sessionId }: { sessionId: string }) {
  const { cwd, model, connected } = useAppStore((state) => {
    const row = state.sessions.find(({ id }) => id === sessionId);
    return {
      cwd: row?.cwd?.trim() ?? "",
      model: row?.model ?? "",
      connected: state.connection === "ready",
    };
  });
  const [check, setCheck] = useState<CheckSummary | null>(null);
  useEffect(() => {
    if (!connected) return;
    let current = true;
    const show = (summary: CheckSummary) => {
      if (!current) return;
      // The text can get longer and move the answers.
      holdTaps();
      setCheck(summary);
    };
    appManager.lastCheck(sessionId).then(
      (result) => show(checkSummary(result)),
      () => show(CHECK_FAILED),
    );
    return () => {
      current = false;
    };
  }, [sessionId, cwd, connected]);

  const name = workspaceName(cwd);
  return (
    <>
      {!!cwd && (
        <Text selectable style={ui.muted}>
          <Text style={styles.label}>Project: </Text>
          {visibleText(name && name !== cwd ? `${name} (${cwd})` : cwd)}
        </Text>
      )}
      {!!model && (
        <Text selectable style={ui.muted}>
          <Text style={styles.label}>Model: </Text>
          {visibleText(model)}
        </Text>
      )}
      <Text selectable style={ui.muted}>
        <Text style={styles.label}>Last check, before this request: </Text>
        {check ? (
          <>
            <Text style={(check.tone === "bad" || check.tone === "old") && styles.warning}>
              {check.label}
            </Text>
            {!!check.detail && `. ${visibleText(check.detail)}`}
          </>
        ) : connected ? (
          "Asking Hermes…"
        ) : (
          "Unknown while the app is not connected"
        )}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  label: { fontWeight: "700" },
  warning: { color: colors.warning },
});
