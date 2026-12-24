import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import { describeCommandRisk, type CommandRiskNotice } from "./approvalRisk";

export function useCommandRisk(command: unknown): CommandRiskNotice {
  return useMemo(() => describeCommandRisk(command), [command]);
}

/** The risk line of an approval that needs nothing else from the check. */
export function CommandRiskFor({ command }: { command: unknown }) {
  return <CommandRisk risk={useCommandRisk(command)} />;
}

/** The risk line on an approval in Chat, the Inbox and the Ops room review. */
export function CommandRisk({ risk }: { risk: CommandRiskNotice }) {
  if (!risk.badge) return <Text style={styles.detail}>{risk.detail}</Text>;
  const color = risk.level === "high" ? colors.danger : colors.warning;
  return (
    <View
      accessible
      accessibilityLabel={`${risk.level === "high" ? "High" : "Medium"} risk. ${risk.detail.replaceAll(" · ", ". ")}`}
      style={styles.row}
    >
      <View
        style={[
          styles.badge,
          {
            borderColor: color,
            backgroundColor: risk.level === "high" ? "#4D262B" : colors.warningSurface,
          },
        ]}
      >
        <Ionicons name="warning-outline" size={12} color={color} />
        <Text style={[styles.badgeText, { color }]}>{risk.badge}</Text>
      </View>
      <Text style={styles.detail}>{risk.detail}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeText: { fontSize: 11, fontWeight: "700", letterSpacing: 0.4 },
  detail: { color: colors.muted, fontSize: 12, flexShrink: 1 },
});
