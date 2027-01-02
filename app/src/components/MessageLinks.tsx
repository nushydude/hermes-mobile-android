import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Linking, Pressable, ScrollView, Text } from "react-native";
import * as Clipboard from "expo-clipboard";
import { colors } from "../theme";
import { readLink, type LinkTarget } from "./messageLink";
import { Sheet } from "./Sheet";
import { settledTap, singleTap } from "./tapGuard";
import { Button, ui } from "./UI";
import { showError } from "./showError";

const OpenLink = createContext<(href: string, text: string) => void>(() => {});

const openAddress = (url: string) =>
  void Linking.openURL(url).catch((error) => showError("Could not open link", error));

/**
 * Opens the links in messages. An agent wrote them, so a link whose text does not say where it leads
 * asks first, and only web and mail addresses open at all.
 */
export function MessageLinks({ chatId, children }: { chatId: string; children: ReactNode }) {
  const [asked, setAsked] = useState<LinkTarget | null>(null);
  useEffect(() => setAsked(null), [chatId]);
  const open = useCallback((href: string, text: string) => {
    const link = readLink(href, text);
    if (!link.url) return;
    if (link.shown) openAddress(link.url);
    else setAsked(link);
  }, []);
  const close = () => setAsked(null);
  return (
    <OpenLink.Provider value={open}>
      {children}
      <Sheet
        visible={!!asked}
        title={
          asked?.kind === "web"
            ? "Open this link?"
            : asked?.kind === "mail"
              ? "Write an email?"
              : "This link does not open here"
        }
        onClose={close}
      >
        {asked && (
          <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 12, gap: 14 }}>
            {asked.kind === "other" ? (
              <Text style={ui.text}>Hermes Mobile opens only web and mail addresses.</Text>
            ) : (
              <>
                <Text style={ui.muted}>{asked.kind === "web" ? "It leads to" : "To"}</Text>
                <Text selectable style={{ color: colors.text, fontSize: 20, fontWeight: "700" }}>
                  {asked.to}
                </Text>
                <Text style={ui.muted}>Full address</Text>
              </>
            )}
            <Text selectable numberOfLines={6} style={[ui.muted, { fontFamily: "monospace" }]}>
              {asked.url}
            </Text>
            {asked.kind !== "other" && (
              <Button
                label={asked.kind === "web" ? "Open link" : "Open mail app"}
                onPress={settledTap(() => {
                  close();
                  openAddress(asked.url);
                })}
              />
            )}
            <Button
              label="Copy address"
              secondary={asked.kind !== "other"}
              onPress={settledTap(() => {
                close();
                void Clipboard.setStringAsync(asked.url);
              })}
            />
          </ScrollView>
        )}
      </Sheet>
    </OpenLink.Provider>
  );
}

/** A link in the text of a message. */
export function MessageLink({
  href,
  text,
  ...props
}: { href: string; text: string } & Pick<ComponentProps<typeof Text>, "style" | "children">) {
  const open = useContext(OpenLink);
  return <Text accessibilityRole="link" onPress={singleTap(() => open(href, text))} {...props} />;
}

/** A link around an image. A picture cannot say where the link leads, so it always asks. */
export function MessageLinkBlock({
  href,
  ...props
}: { href: string } & Pick<ComponentProps<typeof Pressable>, "style" | "children">) {
  const open = useContext(OpenLink);
  return (
    <Pressable accessibilityRole="link" onPress={singleTap(() => open(href, ""))} {...props} />
  );
}
