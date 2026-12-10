import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Feather } from "@expo/vector-icons";
import { colors } from "../theme";
import { parseUnifiedDiff, type DiffFile, type DiffLine } from "./diffParser";

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

const ADD_BG = "#20382E";
const DEL_BG = "#432428";

export interface DiffViewProps {
  diff: string;
  compact?: boolean;
  defaultExpanded?: boolean;
}

function linePrefix(kind: DiffLine["kind"]): string {
  if (kind === "add") return "+";
  if (kind === "del") return "-";
  if (kind === "context") return " ";
  return "";
}

function DiffFileCard({
  file,
  compact,
  initialExpanded,
}: {
  file: DiffFile;
  compact: boolean;
  initialExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(initialExpanded);

  return (
    <View style={[styles.card, compact && styles.cardCompact]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? "Collapse" : "Expand"} diff for ${file.path}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((prev) => !prev)}
        style={({ pressed }) => [styles.header, pressed && styles.headerPressed]}
      >
        <Feather
          name={expanded ? "chevron-down" : "chevron-right"}
          size={15}
          color={colors.muted}
        />
        <Text style={styles.path} numberOfLines={1} ellipsizeMode="middle">
          {file.path}
        </Text>
        <View style={styles.badges}>
          {file.additions > 0 && (
            <View style={[styles.badge, styles.addBadge]}>
              <Text style={[styles.badgeText, styles.addBadgeText]}>+{file.additions}</Text>
            </View>
          )}
          {file.deletions > 0 && (
            <View style={[styles.badge, styles.delBadge]}>
              <Text style={[styles.badgeText, styles.delBadgeText]}>-{file.deletions}</Text>
            </View>
          )}
        </View>
      </Pressable>

      {expanded && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          style={styles.codeScroll}
          contentContainerStyle={styles.codeContent}
        >
          <View style={styles.linesColumn}>
            {file.lines.map((line, idx) => {
              const isHunk = line.kind === "hunk";
              const isMeta = line.kind === "meta";
              const isAdd = line.kind === "add";
              const isDel = line.kind === "del";

              return (
                <View
                  key={`${idx}-${line.kind}`}
                  style={[
                    styles.lineRow,
                    isAdd && styles.lineAdd,
                    isDel && styles.lineDel,
                    isHunk && styles.lineHunk,
                    isMeta && styles.lineMeta,
                  ]}
                >
                  {!compact && !isHunk && !isMeta && (
                    <Text style={styles.gutter}>
                      {line.oldLine != null ? String(line.oldLine).padStart(4, " ") : "    "}{" "}
                      {line.newLine != null ? String(line.newLine).padStart(4, " ") : "    "}
                    </Text>
                  )}
                  {!isHunk && !isMeta && (
                    <Text
                      style={[styles.sigil, isAdd && styles.sigilAdd, isDel && styles.sigilDel]}
                    >
                      {linePrefix(line.kind)}
                    </Text>
                  )}
                  <Text
                    selectable
                    style={[
                      styles.codeText,
                      isAdd && styles.codeTextAdd,
                      isDel && styles.codeTextDel,
                      isHunk && styles.codeTextHunk,
                      isMeta && styles.codeTextMeta,
                    ]}
                  >
                    {line.text || " "}
                  </Text>
                </View>
              );
            })}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

export function DiffView({ diff, compact = false, defaultExpanded }: DiffViewProps) {
  const files = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (files.length === 0) return null;

  const initialExpanded = defaultExpanded ?? !compact;

  const handleCopy = async () => {
    try {
      await Clipboard.setStringAsync(diff);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures on restricted environments.
    }
  };

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      {files.map((file, idx) => (
        <DiffFileCard
          key={`${file.path}-${idx}`}
          file={file}
          compact={compact}
          initialExpanded={initialExpanded}
        />
      ))}
      <View style={styles.actionsRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? "Diff copied" : "Copy diff"}
          onPress={() => {
            void handleCopy();
          }}
          style={({ pressed }) => [styles.copyButton, pressed && styles.copyButtonPressed]}
        >
          <Feather
            name={copied ? "check" : "copy"}
            size={13}
            color={copied ? colors.accent : colors.muted}
          />
          <Text style={[styles.copyLabel, copied && styles.copyLabelDone]}>
            {copied ? "Copied" : "Copy diff"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  containerCompact: {
    gap: 6,
  },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    overflow: "hidden",
  },
  cardCompact: {
    borderRadius: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.raised,
  },
  headerPressed: {
    opacity: 0.78,
  },
  path: {
    flex: 1,
    color: colors.text,
    fontFamily: MONO_FONT,
    fontSize: 12.5,
    fontWeight: "600",
  },
  badges: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  badge: {
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  addBadge: {
    backgroundColor: ADD_BG,
  },
  delBadge: {
    backgroundColor: DEL_BG,
  },
  badgeText: {
    fontFamily: MONO_FONT,
    fontSize: 11.5,
    fontWeight: "700",
  },
  addBadgeText: {
    color: colors.accent,
  },
  delBadgeText: {
    color: colors.danger,
  },
  codeScroll: {
    backgroundColor: colors.bg,
  },
  codeContent: {
    minWidth: "100%",
  },
  linesColumn: {
    minWidth: "100%",
    paddingVertical: 6,
  },
  lineRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 1.5,
  },
  lineAdd: {
    backgroundColor: ADD_BG,
  },
  lineDel: {
    backgroundColor: DEL_BG,
  },
  lineHunk: {
    backgroundColor: colors.lavenderSurface,
    paddingVertical: 4,
    marginVertical: 2,
  },
  lineMeta: {
    backgroundColor: colors.raised,
    paddingVertical: 3,
  },
  gutter: {
    color: colors.muted,
    fontFamily: MONO_FONT,
    fontSize: 11,
    lineHeight: 18,
    marginRight: 8,
    opacity: 0.7,
  },
  sigil: {
    color: colors.muted,
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 18,
    width: 12,
  },
  sigilAdd: {
    color: colors.accent,
    fontWeight: "700",
  },
  sigilDel: {
    color: colors.danger,
    fontWeight: "700",
  },
  codeText: {
    color: colors.text,
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 18,
  },
  codeTextAdd: {
    color: colors.text,
  },
  codeTextDel: {
    color: colors.text,
  },
  codeTextHunk: {
    color: colors.lavender,
    fontWeight: "600",
  },
  codeTextMeta: {
    color: colors.muted,
    fontStyle: "italic",
  },
  actionsRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  copyButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.raised,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  copyButtonPressed: {
    opacity: 0.72,
  },
  copyLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: "600",
  },
  copyLabelDone: {
    color: colors.accent,
  },
});
