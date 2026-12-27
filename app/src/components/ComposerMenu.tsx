import { useState, type ComponentProps } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { appManager } from "../state";
import { colors } from "../theme";
import { CommandBrowser } from "./CommandBrowser";
import { SavedPrompts, type PromptEdit } from "./SavedPrompts";
import { Sheet } from "./Sheet";
import { singleTap } from "./tapGuard";
import { ui } from "./UI";

/** "commands" can also be opened without the menu. */
export type ComposerPage = "menu" | "commands" | "prompts";
const TITLE = { menu: "Add to message", commands: "Commands", prompts: "Saved prompts" };

function Choice({
  icon,
  label,
  about,
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>["name"];
  label: string;
  about?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={about ? `${label}. ${about}` : label}
      onPress={singleTap(onPress)}
      style={({ pressed }) => [ui.row, { minHeight: 56, gap: 16 }, pressed && { opacity: 0.7 }]}
    >
      <Ionicons name={icon} size={22} color={colors.accent} />
      <View style={{ flex: 1 }}>
        <Text style={ui.text}>{label}</Text>
        {!!about && <Text style={ui.muted}>{about}</Text>}
      </View>
    </Pressable>
  );
}

/**
 * Another chat or Home, opened from a notification, closes the menu from outside. An unfinished prompt
 * then waits here until the owner opens the saved prompts again.
 */
let unfinished: PromptEdit | null = null;

/** What can be added to a message. */
export function ComposerMenu({
  sessionId,
  page,
  onPage,
  onPhoto,
  onPhoneFile,
  onCommand,
  onFile,
  onPrompt,
}: {
  sessionId: string;
  page: ComposerPage | null;
  /** Null closes the menu. */
  onPage: (page: ComposerPage | null) => void;
  onPhoto: (camera: boolean) => void;
  onPhoneFile: () => void;
  onCommand: (name: string) => void;
  /** Missing while Hermes does not know the chat yet, and so not its folder. */
  onFile?: () => void;
  onPrompt: (prompt: string) => void;
}) {
  const [kept, setKept] = useState(unfinished);
  const setEdit = (next: PromptEdit | null) => {
    unfinished = next;
    setKept(next);
  };
  const edit = page === "prompts" ? kept : null;
  const close = () => onPage(null);
  const leaveEdit = (then: () => void) => () => {
    if (!edit) return then();
    const leave = () => {
      setEdit(null);
      then();
    };
    if (edit.text.trim() === (edit.saved ?? "")) return leave();
    Alert.alert("Discard this text?", "It is not saved.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: leave },
    ]);
  };
  const photo = (camera: boolean) => () => {
    close();
    onPhoto(camera);
  };
  return (
    <Sheet
      visible={!!page}
      title={
        edit ? (edit.saved === undefined ? "New prompt" : "Edit prompt") : TITLE[page ?? "menu"]
      }
      onClose={leaveEdit(close)}
      onBack={edit ? leaveEdit(() => {}) : undefined}
    >
      {page === "commands" ? (
        <CommandBrowser
          sessionId={sessionId}
          onChoose={(name) => {
            close();
            onCommand(name);
          }}
        />
      ) : page === "prompts" ? (
        <SavedPrompts
          draft={appManager.captureDraft(sessionId).text}
          edit={edit}
          onEdit={setEdit}
          onUse={(prompt) => {
            close();
            onPrompt(prompt);
          }}
        />
      ) : (
        <View style={{ paddingHorizontal: 22, paddingBottom: 14 }}>
          <Choice icon="camera-outline" label="Take a photo" onPress={photo(true)} />
          <Choice icon="image-outline" label="Choose photos" onPress={photo(false)} />
          <Choice
            icon="document-attach-outline"
            label="File from this phone"
            about="A PDF, a text or any other file up to 16 MB"
            onPress={() => {
              close();
              onPhoneFile();
            }}
          />
          <Choice
            icon="terminal-outline"
            label="Command or skill"
            about="Everything that starts with /"
            onPress={() => onPage("commands")}
          />
          <Choice
            icon="bookmark-outline"
            label="Saved prompt"
            about="What you often ask"
            onPress={() => onPage("prompts")}
          />
          {onFile && (
            <Choice
              icon="document-text-outline"
              label="File or folder on the PC"
              about="From the folder of this chat, or type @"
              onPress={() => {
                close();
                onFile();
              }}
            />
          )}
        </View>
      )}
    </Sheet>
  );
}
