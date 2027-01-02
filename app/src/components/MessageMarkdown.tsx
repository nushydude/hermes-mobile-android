import { memo, useMemo, useState, type ReactNode } from "react";
import {
  Image,
  Linking,
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import Markdown, { MarkdownIt, parser, type ASTNode } from "react-native-markdown-display";
import { setScrollCode, useScrollCode } from "../preferences";
import { colors } from "../theme";
import { highlightParts } from "./chatActions";
import { codeParts, type CodePart } from "./codeParts";
import {
  SAFE_MARKDOWN_IMAGE_HANDLERS,
  createMarkdownImageRule,
  type MarkdownImagePlaceholderDescription,
  type MarkdownImagePolicyDecision,
} from "./markdownImagePolicy";
import { MessageLink, MessageLinkBlock } from "./MessageLinks";
import { markdownStylesAssistant, markdownStylesUser } from "./markdownStyles";
import { nodeText, sizeColumns } from "./tableLayout";
import { ui } from "./UI";
import { showError } from "./showError";

const CODE_COLORS: Record<CodePart["kind"], string> = {
  plain: colors.text,
  keyword: "#c9a7ec",
  string: colors.accent,
  number: colors.warning,
};
/** Fewer characters than this fit on the narrowest phone, at the normal text size. */
const LONG_LINE = 36;
/** `plain` shows one colour: for text that still grows, and for the owner's light bubble. */
const Code = memo(function Code({
  value,
  light,
  plain,
}: {
  value: string;
  light: boolean;
  plain: boolean;
}) {
  const parts = useMemo(() => (plain ? null : codeParts(value)), [plain, value]);
  const scrolls = useScrollCode();
  const { fontScale } = useWindowDimensions();
  const long = useMemo(
    () => value.split("\n").some((line) => line.length * fontScale >= LONG_LINE),
    [value, fontScale],
  );
  const text = (
    <Text selectable style={{ fontFamily: "monospace", color: light ? colors.ink : colors.text }}>
      {parts
        ? parts.map((part, i) => (
            <Text key={i} style={{ color: CODE_COLORS[part.kind] }}>
              {part.text}
            </Text>
          ))
        : value}
    </Text>
  );
  const action = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{ minHeight: 48, justifyContent: "center" }}
    >
      <Text style={light ? { color: colors.ink } : ui.muted}>{label}</Text>
    </Pressable>
  );
  return (
    <View
      style={{
        backgroundColor: light ? "#B8D7C2" : colors.raised,
        padding: 12,
        paddingBottom: 0,
        marginVertical: 4,
        borderRadius: 10,
      }}
    >
      {long && scrolls ? <ScrollView horizontal>{text}</ScrollView> : text}
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 24 }}>
        {action("Copy code", () => void Clipboard.setStringAsync(value))}
        {long &&
          action(scrolls ? "Wrap long lines" : "Scroll long lines", () => {
            try {
              setScrollCode(!scrolls);
            } catch (e) {
              showError("Could not save setting", e);
            }
          })}
      </View>
    </View>
  );
});

const SAFE_MARKDOWN_IMAGE_PROPS: Record<string, unknown> = {
  allowedImageHandlers: [...SAFE_MARKDOWN_IMAGE_HANDLERS],
  defaultImageHandler: "",
};

const MarkdownInlineImage = memo(function MarkdownInlineImage({
  uri,
  alt,
  light,
}: {
  uri: string;
  alt: string;
  light: boolean;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  if (failedUri === uri) {
    return (
      <Text style={light ? { color: colors.ink, fontSize: 13 } : ui.muted}>Image unavailable</Text>
    );
  }
  return (
    <Image
      source={{ uri }}
      accessibilityLabel={alt || "Image"}
      resizeMode="contain"
      style={{ width: "100%", height: 220, borderRadius: 10, marginVertical: 4 }}
      onError={() => setFailedUri(uri)}
    />
  );
});

function MarkdownImagePlaceholderCard({
  decision,
  description,
  light,
  onRevealImage,
}: {
  decision: MarkdownImagePolicyDecision;
  description: MarkdownImagePlaceholderDescription;
  light: boolean;
  onRevealImage?: (url: string) => void;
}) {
  const cardBg = light ? "#B8D7C2" : colors.raised;
  const cardBorder = light ? "#7FA99A" : colors.border;
  const titleColor = light ? colors.ink : colors.text;
  const subColor = light ? colors.ink : colors.muted;
  const actionColor = light ? "#245743" : colors.accent;

  return (
    <View
      accessible={false}
      accessibilityLabel={description.accessibilityLabel}
      style={{
        backgroundColor: cardBg,
        borderColor: cardBorder,
        borderWidth: 1,
        borderRadius: 12,
        padding: 10,
        marginVertical: 6,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Ionicons name="image-outline" size={16} color={subColor} />
        <Text style={{ color: titleColor, fontSize: 13, fontWeight: "600", flexShrink: 1 }}>
          {description.title}
        </Text>
      </View>
      {!!description.altText && (
        <Text numberOfLines={2} style={{ color: subColor, fontSize: 12 }}>
          Alt: {description.altText}
        </Text>
      )}
      {(description.canLoadImage || description.canOpenLink) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {description.canLoadImage && decision.loadableUrl && onRevealImage && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={description.loadAccessibilityLabel}
              onPress={() => onRevealImage(decision.loadableUrl!)}
              style={{
                minHeight: 48,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: cardBorder,
                backgroundColor: light ? "#C5E9DF" : colors.surface,
                justifyContent: "center",
              }}
            >
              <Text style={{ color: actionColor, fontSize: 12, fontWeight: "700" }}>
                Load image
              </Text>
            </Pressable>
          )}
          {description.canOpenLink && decision.openableUrl && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={description.openAccessibilityLabel}
              onPress={() =>
                void Linking.openURL(decision.openableUrl!).catch((e) =>
                  showError("Could not open link", e),
                )
              }
              style={{
                minHeight: 48,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: cardBorder,
                backgroundColor: light ? "#C5E9DF" : colors.surface,
                justifyContent: "center",
              }}
            >
              <Text style={{ color: actionColor, fontSize: 12, fontWeight: "700" }}>Open link</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

function buildMarkdownRules(
  light: boolean,
  live: boolean,
  searchQuery: string,
  revealedImageUrls?: ReadonlySet<string>,
  onRevealImage?: (url: string) => void,
) {
  const code = (node: ASTNode) => (
    <Code key={node.key} value={node.content} light={light} plain={live || light} />
  );
  const cell = (kind: "th" | "td") =>
    function Cell(node: ASTNode, children: ReactNode, _parent: unknown, styles: any) {
      const { flex: _flex, ...style } = StyleSheet.flatten(styles[`_VIEW_SAFE_${kind}`]) as any;
      const width = Number(node.attributes.columnWidth) * PixelRatio.getFontScale();
      return (
        // Wide columns get more of the space that is left when the table is narrower than the message.
        <View key={node.key} style={[style, { width, flexGrow: width }]}>
          {children}
        </View>
      );
    };
  return {
    table: (node: ASTNode, children: ReactNode, _parent: unknown, styles: any) => (
      <ScrollView
        key={node.key}
        horizontal
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ minWidth: "100%" }}
      >
        <View style={[styles._VIEW_SAFE_table, { flexGrow: 1 }]}>{children}</View>
      </ScrollView>
    ),
    th: cell("th"),
    td: cell("td"),
    body: (_node: ASTNode, children: ReactNode, _parent: unknown, styles: any) => (
      <View key="body" style={styles._VIEW_SAFE_body}>
        {children}
      </View>
    ),
    ...(searchQuery
      ? {
          text: (
            node: any,
            _children: any,
            _parent: any,
            styles: any,
            inheritedStyles: any = {},
          ) => (
            <Text key={node.key} style={[inheritedStyles, styles.text]}>
              {highlightParts(node.content, searchQuery).map((part, index) => (
                <Text
                  key={index}
                  style={
                    part.match ? { backgroundColor: colors.warning, color: colors.ink } : undefined
                  }
                >
                  {part.text}
                </Text>
              ))}
            </Text>
          ),
        }
      : {}),
    image: createMarkdownImageRule({
      revealedUrls: revealedImageUrls,
      renderImage: ({ key, uri, alt }) => (
        <MarkdownInlineImage key={key} uri={uri} alt={alt} light={light} />
      ),
      renderPlaceholder: ({ key, decision, description }) => (
        <MarkdownImagePlaceholderCard
          key={key}
          decision={decision}
          description={description}
          light={light}
          onRevealImage={onRevealImage}
        />
      ),
    }),
    link: (node: ASTNode, children: ReactNode, _parent: unknown, styles: any) => (
      <MessageLink
        key={node.key}
        href={String(node.attributes.href ?? "")}
        text={nodeText(node)}
        style={styles.link}
      >
        {children}
      </MessageLink>
    ),
    blocklink: (node: ASTNode, children: ReactNode, _parent: unknown, styles: any) => (
      <MessageLinkBlock
        key={node.key}
        href={String(node.attributes.href ?? "")}
        style={styles.image}
      >
        {children as any}
      </MessageLinkBlock>
    ),
    fence: code,
    code_block: code,
  };
}

// Without `typographer`, which draws `--` as a dash and other quotes, also in a command or an address.
const markdownIt = MarkdownIt({ linkify: true });
// Only what starts with http, https or mailto. A file such as README.md also looks like a web address.
markdownIt.linkify.set({ fuzzyLink: false, fuzzyEmail: false }).add("//", null).add("ftp:", null);
// Decoded, the letters of an address could look like those of another host.
markdownIt.normalizeLinkText = (url) => url;
/**
 * The library gives each node a new key each time it reads the text, so React would build every view
 * again for each word that streams in. A key made of the place and type lets it change them instead.
 */
const placeKeys = (nodes: ASTNode[]): ASTNode[] => {
  nodes.forEach((node, index) => {
    node.key = `${index}_${node.type}`;
    placeKeys(node.children);
  });
  return nodes;
};

/** The library builds a new default for each of these on every draw, and then a new renderer. */
const STEADY_PROPS = { markdownit: markdownIt, topLevelMaxExceededItem: null };

/** One message, or a part of one. `live` marks text that still grows. */
export const MessageMarkdown = memo(function MessageMarkdown({
  content,
  user = false,
  live = false,
  searchQuery,
  revealedImageUrls,
  onRevealImage,
}: {
  content: string;
  user?: boolean;
  live?: boolean;
  searchQuery: string;
  revealedImageUrls?: ReadonlySet<string>;
  onRevealImage?: (url: string) => void;
}) {
  const rules = useMemo(
    () => buildMarkdownRules(user, live, searchQuery, revealedImageUrls, onRevealImage),
    [user, live, searchQuery, revealedImageUrls, onRevealImage],
  );
  const nodes = useMemo(
    // Without a renderer of its own, the parser returns the tree.
    () =>
      placeKeys(
        sizeColumns(parser(content, ((tree: ASTNode[]) => tree) as any, markdownIt) as any),
      ),
    [content],
  );
  return (
    <Markdown
      rules={rules}
      style={user ? markdownStylesUser : markdownStylesAssistant}
      {...SAFE_MARKDOWN_IMAGE_PROPS}
      {...STEADY_PROPS}
    >
      {nodes as unknown as ReactNode}
    </Markdown>
  );
});
