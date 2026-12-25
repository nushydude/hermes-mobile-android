import { AppState } from "react-native";
import { appLock } from "../components/AppLockCover";
import { appManager } from "../state";
import { outboundShare } from "./outboundShare";

/**
 * A file name that Android and other computers accept. The time gives each file an address of its
 * own: an app that may still read an earlier file must not find this one there.
 */
export function exportFileName(title: string, at: Date): string {
  const name = title
    .replace(
      /[\\/:*?"<>|%#\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069]+/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "");
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString();
  const time = local.slice(0, 19).replace("T", " ").replaceAll(":", ".");
  return `${Array.from(name).slice(0, 50).join("").trim() || "Hermes chat"} ${time}.md`;
}

/**
 * Lets Hermes write the chat as text, and offers the file to the owner's other apps. Hermes can also
 * write a web page, but that has the system prompt with what Hermes remembers about the owner.
 */
export async function exportChat(
  sessionId: string,
  title: string,
  { redact, wanted }: { redact: boolean; wanted: () => boolean },
): Promise<void> {
  const result = await appManager.request<{ content?: unknown }>("session.export", {
    session_id: sessionId,
    format: "md",
    redact,
  });
  if (typeof result?.content !== "string" || !result.content)
    throw new Error("Hermes sent an empty file.");
  if (!wanted()) return;
  // Android would show the share sheet above the app lock, and not at all from the background.
  if (AppState.currentState !== "active" || appLock.getView() !== "open")
    throw new Error("Not shared, because you left Hermes. Try again.");
  await outboundShare.shareFile({
    name: exportFileName(title, new Date()),
    mime: "text/markdown",
    content: result.content,
  });
}
