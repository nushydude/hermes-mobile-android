import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import { parseUnifiedDiff, type DiffFile, type DiffLine } from "./diffParser";
import { showMore } from "./textParts";
import { Button, ui } from "./UI";

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

// Each line is several native views, so a long diff is drawn in parts.
const FIRST_LINES = 200;
const MORE_LINES = 500;
/** Files after this many lines start closed. */
const OPEN_LINES = 400;
const MORE_FILES = 50;
const LINE_LENGTH = 2000;

const number = (value: number) => value.toLocaleString("en-US");
const clip = (text: string) =>
  text.length > LINE_LENGTH
    ? `${text.slice(0, LINE_LENGTH)}… (${number(text.length - LINE_LENGTH)} more characters)`
    : text;

export interface DiffViewProps {
  diff: string;
  /** Says that the diff itself is not complete. */
  notice?: string;
  compact?: boolean;
  defaultExpanded?: boolean;
  /** The hunks of one file, for a decision about it. No part of a line may be out of view. */
  oneFile?: boolean;
}

function linePrefix(kind: DiffLine["kind"]): string {
  if (kind === "add") return "+";
  if (kind === "del") return "-";
  if (kind === "context") return " ";
  return "";
}

/** A part of a file. Drawing more lines leaves the parts above it alone. */
const DiffLines = memo(function DiffLines({
  lines,
  from,
  to,
  compact,
  wrap,
}: {
  lines: DiffLine[];
  from: number;
  to: number;
  compact: boolean;
  wrap: boolean;
}) {
  return (
    <>
      {lines.slice(from, to).map((line, idx) => {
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
            {!compact && !wrap && !isHunk && !isMeta && (
              <Text style={styles.gutter}>
                {line.oldLine != null ? String(line.oldLine).padStart(4, " ") : "    "}{" "}
                {line.newLine != null ? String(line.newLine).padStart(4, " ") : "    "}
              </Text>
            )}
            {!isHunk && !isMeta && (
              <Text style={[styles.sigil, isAdd && styles.sigilAdd, isDel && styles.sigilDel]}>
                {linePrefix(line.kind)}
              </Text>
            )}
            <Text
              selectable
              style={[
                styles.codeText,
                wrap && styles.codeTextWrap,
                isAdd && styles.codeTextAdd,
                isDel && styles.codeTextDel,
                isHunk && styles.codeTextHunk,
                isMeta && styles.codeTextMeta,
              ]}
            >
              {(wrap ? line.text : clip(line.text)) || " "}
            </Text>
          </View>
        );
      })}
    </>
  );
});

function DiffFileCard({
  file,
  compact,
  wrap,
  initialExpanded,
}: {
  file: DiffFile;
  compact: boolean;
  wrap: boolean;
  initialExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(initialExpanded);
  const [drawn, setDrawn] = useState(FIRST_LINES);
  const total = file.lines.length;
  const parts: Array<[number, number]> = [[0, FIRST_LINES]];
  for (let from = FIRST_LINES; from < drawn; from += MORE_LINES)
    parts.push([from, from + MORE_LINES]);
  const changes = [
    file.additions > 0 && `${file.additions} added`,
    file.deletions > 0 && `${file.deletions} removed`,
  ].filter(Boolean);
  const lines = (
    <View style={styles.linesColumn}>
      {parts.map(([from, to]) => (
        <DiffLines
          key={from}
          lines={file.lines}
          from={from}
          to={to}
          compact={compact}
          wrap={wrap}
        />
      ))}
    </View>
  );

  return (
    <View style={[styles.card, compact && styles.cardCompact]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          `${expanded ? "Collapse" : "Expand"} diff for ${file.path}`,
          ...changes,
        ].join(", ")}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((prev) => !prev)}
        style={({ pressed }) => [styles.header, pressed && styles.headerPressed]}
      >
        <Ionicons
          name={expanded ? "chevron-down" : "chevron-forward"}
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

      {expanded && wrap && <View style={styles.codeScroll}>{lines}</View>}
      {expanded && !wrap && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          style={styles.codeScroll}
          contentContainerStyle={styles.codeContent}
        >
          {lines}
        </ScrollView>
      )}
      {expanded && drawn < total && (
        <View style={styles.more}>
          <Button
            secondary
            label={showMore(total - drawn, MORE_LINES, "lines")}
            about={file.path}
            onPress={() => setDrawn(drawn + MORE_LINES)}
          />
        </View>
      )}
    </View>
  );
}

export function DiffView({
  diff,
  notice,
  compact = false,
  defaultExpanded,
  oneFile = false,
}: DiffViewProps) {
  const files = useMemo(() => parseUnifiedDiff(diff, oneFile), [diff, oneFile]);
  const [drawnFiles, setDrawnFiles] = useState(MORE_FILES);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (files.length === 0) return null;

  const initialExpanded = defaultExpanded ?? !compact;
  const sum = (kind: "additions" | "deletions") =>
    number(files.reduce((total, file) => total + file[kind], 0));
  let room = OPEN_LINES;
  const startsOpen = files.map((file) => {
    const open = initialExpanded && room > 0;
    room -= Math.min(file.lines.length, FIRST_LINES);
    return open;
  });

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
      {!!notice && <Text style={[ui.muted, { color: colors.warning }]}>{notice}</Text>}
      {files.length > 1 && (
        <Text style={ui.muted}>
          {number(files.length)} files, {sum("additions")} lines added, {sum("deletions")} removed.
          {!startsOpen.every(Boolean) && " Open a file to see its lines."}
        </Text>
      )}
      {files.slice(0, drawnFiles).map((file, idx) => (
        <DiffFileCard
          key={`${file.path}-${idx}`}
          file={file}
          compact={compact}
          wrap={oneFile}
          initialExpanded={startsOpen[idx]}
        />
      ))}
      {files.length > drawnFiles && (
        <Button
          secondary
          label={showMore(files.length - drawnFiles, MORE_FILES, "files")}
          onPress={() => setDrawnFiles(drawnFiles + MORE_FILES)}
        />
      )}
      <View style={styles.actionsRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? "Diff copied" : "Copy diff"}
          onPress={() => {
            void handleCopy();
          }}
          style={({ pressed }) => [styles.copyButton, pressed && styles.copyButtonPressed]}
        >
          <Ionicons
            name={copied ? "checkmark" : "copy-outline"}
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
    minHeight: 48,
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
    backgroundColor: colors.added,
  },
  delBadge: {
    backgroundColor: colors.removed,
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
  more: {
    padding: 8,
    backgroundColor: colors.bg,
  },
  lineRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 1.5,
  },
  lineAdd: {
    backgroundColor: colors.added,
  },
  lineDel: {
    backgroundColor: colors.removed,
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
  codeTextWrap: {
    flex: 1,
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
    minHeight: 48,
    paddingHorizontal: 12,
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
