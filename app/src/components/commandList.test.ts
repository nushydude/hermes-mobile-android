import { expect, it } from "vitest";
import { commandGroups, findCommands, withCommand } from "./commandList";

const skill = ["/trip-planner", "Plan a trip, with status updates"];
const catalog = {
  // All commands, and the skills only here.
  pairs: [
    ["/status", "Show session info"],
    ["/clear", "Clear screen"],
    ["/mouse", "Set mouse tracking"],
    skill,
    ["no slash", "x"],
    [],
    null,
  ],
  categories: [
    {
      name: "Session",
      pairs: [
        ["/status", "Show session info"],
        ["/clear", "Clear screen"],
        ["/undo", "Take back a turn"],
      ],
    },
    { name: "TUI", pairs: [["/mouse", "Set mouse tracking"]] },
    { name: "User commands", pairs: [["/deploy", "exec: make deploy"]] },
    null,
  ],
  skills: { "/trip-planner": { usage: 3, origin: "user" } },
  commands: {
    "/status": { slash_exec: true },
    "/clear": { slash_exec: false },
    "/undo": { slash_exec: false },
  },
};
const names = (groups: ReturnType<typeof commandGroups>) =>
  groups.map(({ title, data }) => [title, ...data.map(({ name }) => name)]);

it("lists what works from the phone", () => {
  expect(names(commandGroups(catalog))).toEqual([
    ["Session", "/status", "/undo"],
    ["User commands", "/deploy"],
    ["Skills", "/trip-planner"],
  ]);
});

it("lists all commands of a gateway that does not say which work", () => {
  expect(names(commandGroups({ pairs: [["/status", "Show info"], ["/clear"]] }))).toEqual([
    ["Commands", "/status", "/clear"],
  ]);
  for (const nothing of [null, undefined, "x", {}, { categories: "x" }])
    expect(commandGroups(nothing)).toEqual([]);
});

it("finds words in names and descriptions, names first", () => {
  const find = (query: string) => names(findCommands(commandGroups(catalog), query));
  expect(find("  ")).toHaveLength(3);
  expect(find("/STAT")).toEqual([
    ["Session", "/status"],
    ["Skills", "/trip-planner"],
  ]);
  expect(find("trip updates")).toEqual([["Skills", "/trip-planner"]]);
  expect(find("nothing")).toEqual([]);
  const [group] = findCommands(
    [
      {
        title: "",
        data: [
          { name: "/a", about: "plan" },
          { name: "/plan", about: "" },
        ],
      },
    ],
    "plan",
  );
  expect(group.data.map(({ name }) => name)).toEqual(["/plan", "/a"]);
});

it("keeps what is typed as the text of the command", () => {
  expect(withCommand("", "/plan")).toBe("/plan ");
  expect(withCommand("/", "/plan")).toBe("/plan ");
  expect(withCommand("/pl", "/plan")).toBe("/plan ");
  expect(withCommand("/goal Oslo\nin May", "/plan")).toBe("/plan Oslo\nin May");
  expect(withCommand("Oslo in May ", "/plan")).toBe("/plan Oslo in May ");
  expect(withCommand("/usr/local is full", "/plan")).toBe("/plan /usr/local is full");
});
