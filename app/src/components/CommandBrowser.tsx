import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, SectionList, Text, TextInput, View } from "react-native";
import { appManager, isProvisionalSessionId } from "../state";
import { colors } from "../theme";
import { commandGroups, findCommands, type CommandGroup } from "./commandList";
import { describeError } from "./describeError";
import { singleTap } from "./tapGuard";
import { Button, ui } from "./UI";

/** All commands and skills of Hermes with what they do. */
export function CommandBrowser({
  sessionId,
  onChoose,
}: {
  sessionId: string;
  onChoose: (name: string) => void;
}) {
  const [groups, setGroups] = useState<CommandGroup[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const load = useCallback(() => {
    let live = true;
    setError("");
    appManager
      // Skills can belong to the chat's own folder.
      .request(
        "commands.catalog",
        isProvisionalSessionId(sessionId) ? {} : { session_id: sessionId },
      )
      .then((answer) => live && setGroups(commandGroups(answer)))
      .catch((e: unknown) => live && setError(describeError(e)));
    return () => {
      live = false;
    };
  }, [sessionId]);
  useEffect(load, [load]);
  const found = useMemo(() => findCommands(groups ?? [], query), [groups, query]);
  return (
    <View style={{ flexShrink: 1, paddingHorizontal: 22, paddingTop: 8, gap: 8 }}>
      <TextInput
        accessibilityLabel="Search commands"
        autoCapitalize="none"
        autoCorrect={false}
        value={query}
        onChangeText={setQuery}
        placeholder="Search commands and skills"
        placeholderTextColor={colors.muted}
        style={ui.input}
      />
      {error ? (
        <View style={{ gap: 8, paddingBottom: 22 }}>
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {error}
          </Text>
          <Button label="Try again" secondary onPress={load} />
        </View>
      ) : !groups ? (
        <ActivityIndicator color={colors.accent} style={{ paddingBottom: 22 }} />
      ) : !found.length ? (
        <Text style={[ui.muted, { paddingBottom: 22 }]}>
          {groups.length ? "No command matches." : "Hermes gave no commands."}
        </Text>
      ) : (
        <SectionList
          sections={found}
          keyExtractor={({ name }) => name}
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: 22 }}
          renderSectionHeader={({ section }) => (
            <Text accessibilityRole="header" style={[ui.label, { paddingTop: 12 }]}>
              {section.title}
            </Text>
          )}
          renderItem={({ item: { name, about } }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${name}. ${about}`}
              onPress={singleTap(() => onChoose(name))}
              style={{
                minHeight: 56,
                paddingVertical: 8,
                justifyContent: "center",
                borderBottomWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Text style={{ color: colors.accent, fontWeight: "700" }}>{name}</Text>
              {!!about && <Text style={ui.muted}>{about}</Text>}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}
