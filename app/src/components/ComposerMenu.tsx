import type { ComponentProps } from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors } from "../theme";
import { CommandBrowser } from "./CommandBrowser";
import { Sheet } from "./Sheet";
import { singleTap } from "./tapGuard";
import { ui } from "./UI";

/** "commands" can also be opened without the menu. */
export type ComposerPage = "menu" | "commands";
const TITLE = { menu: "Add to message", commands: "Commands" };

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

/** What can be added to a message. */
export function ComposerMenu({
  sessionId,
  page,
  onPage,
  onPhoto,
  onCommand,
  onFile,
}: {
  sessionId: string;
  page: ComposerPage | null;
  /** Null closes the menu. */
  onPage: (page: ComposerPage | null) => void;
  onPhoto: (camera: boolean) => void;
  onCommand: (name: string) => void;
  /** Missing while Hermes does not know the chat yet, and so not its folder. */
  onFile?: () => void;
}) {
  const close = () => onPage(null);
  const photo = (camera: boolean) => () => {
    close();
    onPhoto(camera);
  };
  return (
    <Sheet visible={!!page} title={TITLE[page ?? "menu"]} onClose={close}>
      {page === "commands" ? (
        <CommandBrowser
          sessionId={sessionId}
          onChoose={(name) => {
            close();
            onCommand(name);
          }}
        />
      ) : (
        <View style={{ paddingHorizontal: 22, paddingBottom: 14 }}>
          <Choice icon="camera-outline" label="Take a photo" onPress={photo(true)} />
          <Choice icon="image-outline" label="Choose photos" onPress={photo(false)} />
          <Choice
            icon="terminal-outline"
            label="Command or skill"
            about="Everything that starts with /"
            onPress={() => onPage("commands")}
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
