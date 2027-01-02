import { useEffect, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import { timeLeft } from "./timeLeftText";

/** A timer can end a little early, before the text has changed. */
const LATER = 50;

/** How long a request still waits for an answer. Null when it has no time limit. */
export function useTimeLeft(expiresAt: number | undefined) {
  const [clock, setClock] = useState(() => ({ expiresAt, now: Date.now() }));
  // The time of an earlier request would promise too much for this one.
  if (clock.expiresAt !== expiresAt) setClock({ expiresAt, now: Date.now() });
  const left = expiresAt === undefined ? null : timeLeft(expiresAt, clock.now);
  const changesIn = left?.changesIn ?? null;
  useEffect(() => {
    if (changesIn === null) return;
    const update = () => setClock({ expiresAt, now: Date.now() });
    const timer = setTimeout(update, changesIn + LATER);
    // Timers stand still while the phone sleeps.
    const awake = AppState.addEventListener("change", (state) => {
      if (state === "active") update();
    });
    return () => {
      clearTimeout(timer);
      awake.remove();
    };
  }, [clock, expiresAt, changesIn]);
  return left;
}

export function TimeLeft({ expiresAt, label }: { expiresAt?: number; label?: string }) {
  const left = useTimeLeft(expiresAt);
  if (!left) return null;
  const color = left.soon ? colors.danger : colors.warning;
  return (
    <View style={styles.row}>
      <Ionicons name="time-outline" size={15} color={color} />
      <Text style={[styles.text, { color }]}>{label ? `${label}: ${left.text}` : left.text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  text: { flexShrink: 1, fontSize: 13, fontWeight: "700" },
});
