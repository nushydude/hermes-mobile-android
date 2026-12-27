import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { appManager } from "../state";
import type { ArchivedChat } from "../state/archivedChats";
import { colors } from "../theme";
import { age, counted } from "./chatRow";
import { describeError } from "./describeError";
import { Sheet } from "./Sheet";
import { showError } from "./showError";
import { holdTaps, singleTap } from "./tapGuard";
import { Button, ui } from "./UI";

/** Lists the archived chats of the PC, to open one or to put it back into the chat list. */
export function ArchivedChatsSheet({ epoch, onClose }: { epoch: number; onClose: () => void }) {
  const [chats, setChats] = useState<ArchivedChat[]>([]);
  /** Where the next page starts; null when all are loaded. */
  const [next, setNext] = useState<number | null>(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restored, setRestored] = useState<string | null>(null);

  async function load(offset: number) {
    setLoading(true);
    setError(null);
    try {
      const page = await appManager.listArchived(offset, epoch);
      setChats((shown) => {
        const known = new Set(shown.map((chat) => chat.id));
        return [...shown, ...page.chats.filter((chat) => !known.has(chat.id))];
      });
      setNext(page.next);
    } catch (reason) {
      setError(describeError(reason, "Could not load archived chats."));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load(0);
    // The sheet is mounted again each time it opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function restore(chat: ArchivedChat) {
    setRestoring(chat.id);
    try {
      await appManager.unarchiveSession(chat, epoch);
      holdTaps(); // the next chat moves up, under the finger
      setChats((shown) => shown.filter((row) => row.id !== chat.id));
      // What is left to load moved up by one as well.
      setNext((offset) => offset && offset - 1);
      setRestored(chat.title);
    } catch (reason) {
      showError("Could not unarchive chat", reason);
    } finally {
      setRestoring(null);
    }
  }

  const wanted = query.trim().toLowerCase();
  const shown = chats.filter((chat) => chat.title.toLowerCase().includes(wanted));
  const more = next !== null;
  const status = error
    ? null
    : loading
      ? "Loading archived chats…"
      : !chats.length && !more
        ? "No archived chats."
        : !shown.length && more
          ? `Not among the ${counted(chats.length, "chat")} loaded so far.`
          : !shown.length
            ? "No archived chat matches."
            : null;
  return (
    <Sheet visible title="Archived chats" onClose={onClose}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: 24, gap: 12 }}
      >
        {(chats.length > 8 || (chats.length > 0 && more) || !!query) && (
          <TextInput
            accessibilityLabel="Find an archived chat"
            placeholder="Find an archived chat"
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            value={query}
            onChangeText={setQuery}
            style={ui.input}
          />
        )}
        {restored && (
          <Text accessibilityLiveRegion="polite" style={ui.muted}>
            “{restored}” is back in your chats.
          </Text>
        )}
        {shown.map((chat) => {
          const used = age(chat.lastActive);
          return (
            <View key={chat.id} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={[`Open ${chat.title}`, used.said].filter(Boolean).join(", ")}
                onPress={singleTap(() => {
                  onClose();
                  void appManager.openArchivedChat(chat, epoch).catch(() => {});
                })}
                style={{ flex: 1, minHeight: 48, justifyContent: "center" }}
              >
                <Text numberOfLines={2} style={ui.text}>
                  {chat.title}
                </Text>
                {!!used.said && <Text style={ui.muted}>Last used {used.said}</Text>}
              </Pressable>
              <Button
                label={restoring === chat.id ? "Unarchiving…" : "Unarchive"}
                about={chat.title}
                secondary
                disabled={restoring !== null || loading}
                onPress={singleTap(() => void restore(chat))}
              />
            </View>
          );
        })}
        {status && (
          <Text accessibilityLiveRegion="polite" style={ui.muted}>
            {status}
          </Text>
        )}
        {error && <Text style={{ color: colors.danger, fontSize: 14 }}>{error}</Text>}
        {!loading && more && (
          <Button
            label={error ? "Try again" : "Load more"}
            secondary
            disabled={restoring !== null}
            onPress={singleTap(() => void load(next))}
          />
        )}
      </ScrollView>
    </Sheet>
  );
}
