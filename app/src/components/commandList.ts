import { parseSlash } from "./slash";

export interface Command {
  /** With its slash. */
  name: string;
  about: string;
}
export interface CommandGroup {
  title: string;
  data: Command[];
}

/** The app does these itself, also when Hermes would refuse them from a phone. */
const OWN = new Set(["/model", "/undo", "/retry", "/branch", "/compress"]);
const obj = (value: unknown): Record<string, any> =>
  value && typeof value === "object" ? (value as Record<string, any>) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The commands of `commands.catalog` that work from the phone, in the groups that Hermes gives. */
export function commandGroups(answer: unknown): CommandGroup[] {
  const { categories, pairs, commands } = obj(answer);
  const about = obj(commands);
  const works = (name: string, group: string) =>
    OWN.has(name) ||
    // Hermes names no such detail for skills, for the owner's own commands and for its terminal.
    (obj(about[name]).slash_exec ?? group !== "TUI");
  const groups = list(categories);
  const grouped = new Set(
    groups.flatMap((group) => list(obj(group).pairs).map((pair) => list(pair)[0])),
  );
  // Hermes lists its skills only among all commands, in no group.
  const others = list(pairs).filter((pair) => !grouped.has(list(pair)[0]));
  return [...groups, { name: groups.length ? "Skills" : "Commands", pairs: others }]
    .map((value) => {
      const { name, pairs } = obj(value);
      const title = String(name ?? "");
      const data = list(pairs)
        .map((pair) => ({ name: String(list(pair)[0] ?? ""), about: String(list(pair)[1] ?? "") }))
        .filter((command) => /^\/[^\s/]+$/.test(command.name) && works(command.name, title));
      return { title, data };
    })
    .filter((group) => group.data.length > 0);
}

/** Those whose name or description has every word. Names that start with the text come first. */
export function findCommands(groups: CommandGroup[], query: string): CommandGroup[] {
  const words = query
    .toLowerCase()
    .split(/[\s/]+/)
    .filter(Boolean);
  if (!words.length) return groups;
  const starts = ({ name }: Command) => name.toLowerCase().startsWith(`/${words[0]}`);
  return groups
    .map(({ title, data }) => {
      const found = data.filter(({ name, about }) =>
        words.every((word) => `${name} ${about}`.toLowerCase().includes(word)),
      );
      return {
        title,
        data: [...found.filter(starts), ...found.filter((command) => !starts(command))],
      };
    })
    .filter((group) => group.data.length > 0);
}

/** Puts a command before what is typed, in place of the command that is already there. */
export const withCommand = (draft: string, name: string) =>
  `${name} ${(parseSlash(draft)?.arg ?? draft).trimStart()}`;
