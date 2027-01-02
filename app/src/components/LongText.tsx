import { memo, useMemo, useState, type ReactNode } from "react";
import { Text, View, type StyleProp, type TextStyle } from "react-native";
import * as Clipboard from "expo-clipboard";
import { colors } from "../theme";
import { highlightParts } from "./chatActions";
import { notShown, textParts } from "./textParts";
import { Button } from "./UI";

const MARK = { backgroundColor: colors.warning, color: colors.ink };
const Part = memo(function Part({
  text,
  style,
  searchQuery,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
  searchQuery: string;
}) {
  return (
    <Text selectable style={style}>
      {searchQuery
        ? highlightParts(text, searchQuery).map((piece, index) => (
            <Text key={index} style={piece.match ? MARK : undefined}>
              {piece.text}
            </Text>
          ))
        : text}
    </Text>
  );
});

/** Plain text of any length. It starts with the first part and shows the rest on request. */
export function LongText({
  text,
  style,
  searchQuery = "",
  copy = false,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
  /** Marks these words, and shows the part with the first of them. */
  searchQuery?: string;
  /** Offers to copy all of it, where nothing else does. */
  copy?: boolean;
}) {
  const parts = useMemo(() => textParts(text), [text]);
  const [drawn, setDrawn] = useState<ReadonlySet<number>>(() => new Set([0]));
  const draw = (index: number) => setDrawn(new Set(drawn).add(index));
  const hit = useMemo(
    () =>
      searchQuery
        ? parts.findIndex((part) => highlightParts(part, searchQuery).some(({ match }) => match))
        : -1,
    [parts, searchQuery],
  );
  // The part stays when the search is closed.
  if (hit >= 0 && !drawn.has(hit)) draw(hit);

  const rows: ReactNode[] = [];
  for (let index = 0; index < parts.length; index++) {
    if (drawn.has(index)) {
      // The next part starts on a line of its own.
      const shown = index < parts.length - 1 ? parts[index].replace(/\n$/, "") : parts[index];
      rows.push(<Part key={index} text={shown} style={style} searchQuery={searchQuery} />);
      continue;
    }
    const first = index;
    while (index < parts.length - 1 && !drawn.has(index + 1)) index++;
    rows.push(
      <View key={first} style={{ marginVertical: 8 }}>
        <Button
          secondary
          label={`Show more (${notShown(parts.slice(first, index + 1))} not shown)`}
          onPress={() => draw(first)}
        />
      </View>,
    );
  }
  return (
    <View>
      {rows}
      {copy && parts.length > 1 && (
        <View style={{ marginTop: 8 }}>
          <Button
            secondary
            label="Copy all"
            onPress={() => void Clipboard.setStringAsync(text).catch(() => {})}
          />
        </View>
      )}
    </View>
  );
}
