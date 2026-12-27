import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import { appManager } from "../state";
import { colors } from "../theme";
import { describeError } from "./describeError";
import { mentionItems, wordToAsk, type MentionItem } from "./mentions";
import { settledTap } from "./tapGuard";
import { ui } from "./UI";

/** What Hermes offers for the `@` word that is being typed. One row, because the keyboard is open. */
export function MentionBar({
  sessionId,
  word,
  onChoose,
}: {
  sessionId: string;
  word: string;
  onChoose: (item: MentionItem) => void;
}) {
  const [found, setFound] = useState<{ word: string; items: MentionItem[]; problem: string }>();
  useEffect(() => {
    let live = true;
    const show = (items: MentionItem[], problem: string) =>
      live && setFound({ word, items, problem });
    const ask = (word: string) =>
      appManager
        .request("complete.path", { word: wordToAsk(word), session_id: sessionId })
        .then((answer) => mentionItems(answer, word));
    const timer = setTimeout(() => {
      // For the "@" alone Hermes names only its special words, and no files.
      Promise.all(word === "@" ? [ask("@./"), ask("@")] : [ask(word)])
        .then((lists) => show(lists.flat(), "Hermes lists no files for this chat."))
        .catch((e: unknown) => show([], describeError(e)));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [sessionId, word]);
  // While the answer for a quite different word is on its way.
  if (found && !word.startsWith(found.word) && !found.word.startsWith(word)) return null;
  // A longer word can be a name, and then nothing needs to be said.
  if (!found?.items.length)
    return found && word === "@" ? <Text style={ui.muted}>{found.problem}</Text> : null;
  return (
    <ScrollView
      // Starts at the best match again.
      key={found.word}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8 }}
    >
      {found.items.map((item) => (
        <Pressable
          key={item.insert}
          accessibilityRole="button"
          accessibilityLabel={item.about ? `${item.label}. ${item.about}` : item.label}
          onPress={settledTap(() => onChoose(item))}
          style={{
            minWidth: 48,
            minHeight: 48,
            maxWidth: 220,
            paddingHorizontal: 12,
            paddingVertical: 4,
            justifyContent: "center",
            borderRadius: 12,
            backgroundColor: colors.surface,
          }}
        >
          <Text numberOfLines={1} ellipsizeMode="middle" style={{ color: colors.accent }}>
            {item.label}
          </Text>
          {!!item.about && (
            <Text numberOfLines={1} ellipsizeMode="head" style={[ui.muted, { fontSize: 12 }]}>
              {item.about}
            </Text>
          )}
        </Pressable>
      ))}
    </ScrollView>
  );
}
