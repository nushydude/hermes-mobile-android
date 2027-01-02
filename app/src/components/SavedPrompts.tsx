import { Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  areSavedPromptsKnown,
  deletePrompt,
  LONGEST_PROMPT,
  savePrompt,
  useSavedPrompts,
} from "../savedPrompts";
import { colors } from "../theme";
import { showError } from "./showError";
import { settledTap, singleTap } from "./tapGuard";
import { Button, ui } from "./UI";

export interface PromptEdit {
  text: string;
  /** Missing for a new prompt. */
  saved?: string;
}

/** The list of saved prompts, or one of them while it is changed. */
export function SavedPrompts({
  draft,
  edit,
  onEdit,
  onUse,
}: {
  /** What is typed in the chat, which can be saved too. */
  draft: string;
  edit: PromptEdit | null;
  /** Null returns to the list. */
  onEdit: (edit: PromptEdit | null) => void;
  onUse: (prompt: string) => void;
}) {
  const prompts = useSavedPrompts();
  const attempt = (failed: string, action: () => void) => {
    try {
      action();
      onEdit(null);
    } catch (e) {
      showError(failed, e);
    }
  };
  if (edit) {
    const { saved, text } = edit;
    return (
      <ScrollView
        keyboardShouldPersistTaps="handled"
        style={{ flexGrow: 0, flexShrink: 1 }}
        contentContainerStyle={{ paddingHorizontal: 22, paddingTop: 8, paddingBottom: 22, gap: 12 }}
      >
        <TextInput
          accessibilityLabel="Prompt"
          autoFocus
          multiline
          maxLength={LONGEST_PROMPT}
          value={text}
          onChangeText={(next) => onEdit({ saved, text: next })}
          placeholder="What you often ask"
          placeholderTextColor={colors.muted}
          style={[ui.input, { minHeight: 110, maxHeight: 220, textAlignVertical: "top" }]}
        />
        <Button
          label="Save"
          disabled={!text.trim() || text.trim() === saved}
          onPress={singleTap(() => attempt("Could not save", () => savePrompt(text, saved)))}
        />
        {saved !== undefined && (
          <Button
            label="Delete"
            secondary
            onPress={() =>
              Alert.alert("Delete this prompt?", "You cannot undo this.", [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () => attempt("Could not delete", () => deletePrompt(saved)),
                },
              ])
            }
          />
        )}
      </ScrollView>
    );
  }
  const typed = draft.trim();
  return (
    <ScrollView
      style={{ flexGrow: 0, flexShrink: 1 }}
      contentContainerStyle={{ paddingHorizontal: 22, paddingTop: 8, paddingBottom: 22, gap: 8 }}
    >
      {!prompts.length && (
        <Text style={ui.muted}>
          {areSavedPromptsKnown()
            ? "Save here what you often ask. Saved prompts stay on this phone."
            : "Your saved prompts could not be read. Close this and try again."}
        </Text>
      )}
      {prompts.map((prompt) => (
        <View key={prompt} style={[ui.row, { borderBottomWidth: 1, borderColor: colors.border }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={prompt}
            accessibilityHint="Adds it to your message"
            onPress={singleTap(() => onUse(prompt))}
            style={{ flex: 1, minHeight: 56, paddingVertical: 8, justifyContent: "center" }}
          >
            <Text numberOfLines={3} style={ui.text}>
              {prompt}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Edit: ${prompt}`}
            onPress={settledTap(() => onEdit({ saved: prompt, text: prompt }))}
            style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="create-outline" size={20} color={colors.muted} />
          </Pressable>
        </View>
      ))}
      {!!typed && typed.length <= LONGEST_PROMPT && !prompts.includes(typed) && (
        <Button
          label="Save what is typed now"
          secondary
          onPress={settledTap(() => onEdit({ text: typed }))}
        />
      )}
      <Button label="New prompt" secondary onPress={settledTap(() => onEdit({ text: "" }))} />
    </ScrollView>
  );
}
