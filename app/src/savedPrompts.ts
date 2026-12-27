import { withCommand } from "./components/commandList";
import { parseSlash } from "./components/slash";
import { preference } from "./preferences";

/** On this phone only, and not tied to a gateway. */
const prompts = preference("saved_prompts", parsePrompts, JSON.stringify);
export const useSavedPrompts = prompts.use;
export const areSavedPromptsKnown = prompts.isKnown;

const MOST = 50;
export const LONGEST_PROMPT = 4_000;

function parsePrompts(saved: string | undefined): string[] {
  try {
    const list: unknown = JSON.parse(saved ?? "[]");
    return Array.isArray(list) ? list.filter((text) => typeof text === "string" && text) : [];
  } catch {
    return [];
  }
}
function current() {
  // Saving a changed default would replace the prompts that could not be read.
  if (!prompts.isKnown()) throw Error("Your saved prompts could not be read. Try again.");
  return prompts.get();
}
/** Adds a prompt, or puts it in place of `old`. */
export function savePrompt(typed: string, old?: string) {
  const text = typed.trim();
  if (!text) throw Error("The prompt is empty.");
  if (text.length > LONGEST_PROMPT)
    throw Error(`A saved prompt can have up to ${LONGEST_PROMPT} characters.`);
  const saved = current();
  if (text === old) return;
  if (saved.includes(text)) throw Error("You already have this prompt.");
  const at = old === undefined ? -1 : saved.indexOf(old);
  if (at < 0 && saved.length >= MOST) throw Error(`You can save up to ${MOST} prompts.`);
  prompts.set(at < 0 ? [text, ...saved] : saved.map((prompt) => (prompt === old ? text : prompt)));
}
export const deletePrompt = (text: string) =>
  prompts.set(current().filter((saved) => saved !== text));

/** After what is typed, or before it when the prompt is a command. */
export function withPrompt(draft: string, prompt: string): string {
  if (!draft.trim()) return prompt;
  if (parseSlash(prompt)) return withCommand(draft, prompt);
  return `${draft.trimEnd()}\n${prompt}`;
}
