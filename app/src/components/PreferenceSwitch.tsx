import { StyleSheet, Switch, Text, View } from "react-native";
import { colors } from "../theme";
import { ui } from "./UI";

export function PreferenceSwitch({
  label,
  description,
  value,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <Text style={ui.text}>{label}</Text>
        {description && <Text style={styles.description}>{description}</Text>}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        thumbColor={value ? colors.accent : colors.muted}
        trackColor={{ false: colors.border, true: colors.accentSurface }}
        style={ui.switch}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  copy: { flex: 1, gap: 5 },
  description: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
