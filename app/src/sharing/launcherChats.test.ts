import { beforeEach, expect, it, vi } from "vitest";
import type { SessionRow } from "../state";

const m = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    state: { started: true, credentialsConfigured: true, sessions: [] as any[] },
    origin: "https://a.test" as string | null,
    names: { wanted: true, known: true },
    offered: vi.fn(async (_offered: { id: string }[], _others: { id: string }[]) => true),
  };
});
vi.mock("../state", () => ({
  isProvisionalSessionId: (id: string) => id.startsWith("creating:"),
  appManager: {
    getState: () => m.state,
    getConfiguredOrigin: () => m.origin,
    subscribe: m.subscribe,
  },
}));
vi.mock("../preferences", () => ({
  getWidgetShowTitles: () => m.names.wanted,
  isWidgetShowTitlesKnown: () => m.names.known,
  subscribeWidgetShowTitles: m.subscribe,
}));
vi.mock("./nativeSharing", () => ({ setRecentChats: m.offered }));
import { recentChats, watchLauncherChats } from "./launcherChats";

const chat = (id: string, last_active_at: number | string = 1, more = {}): SessionRow => ({
  id,
  title: `Chat ${id}`,
  last_active_at,
  ...more,
});
const change = async (state: Partial<typeof m.state> = {}) => {
  m.state = { ...m.state, ...state };
  m.listeners.forEach((listener) => listener());
  await Promise.resolve();
  await Promise.resolve();
};
/** The chats of each request since the last look. */
const offers = () => m.offered.mock.calls.splice(0).map(([chats]) => chats.map(({ id }) => id));

beforeEach(() => {
  m.state = { started: true, credentialsConfigured: true, sessions: [] };
  m.origin = "https://a.test";
  m.names = { wanted: true, known: true };
  m.listeners.clear();
  m.offered.mockReset();
  m.offered.mockResolvedValue(true);
});

it("takes the last used chats that can be named and opened", () => {
  const rows = [
    chat("old", 5),
    chat("a/b", "1970-01-01T00:00:50Z"),
    chat("pinned", 2, { pinned: true }),
    chat("even older", 1),
    chat("creating:1", 99),
    chat("job", 98, { source: "cron" }),
    chat("gone", 97, { session_unavailable: true }),
    chat("untitled", 96, { title: "  " }),
    chat("long", 40, { title: `  ${"x".repeat(200)}` }),
    chat("mid", 30),
  ];
  const { offered, others } = recentChats(rows);
  expect(offered.map(({ id }) => id)).toEqual(["a/b", "long", "mid", "old"]);
  expect(others.map(({ id }) => id)).toEqual(["even older", "pinned"]);
  expect(offered[0]).toEqual({
    id: "a/b",
    title: "Chat a/b",
    url: "hermesmobile://session/a%2Fb",
  });
  expect(offered[1].title).toHaveLength(100);
});

it("offers chats only when it is known that the owner wants it", async () => {
  m.state.started = false;
  m.names.known = false;
  const stop = watchLauncherChats();
  await change({ sessions: [chat("a")] });
  await change({ started: true });
  expect(offers()).toEqual([]);
  m.names.known = true;
  await change();
  expect(offers()).toEqual([["a"]]);

  await change({ sessions: [chat("a")] }); // a new list with the same chats
  expect(offers()).toEqual([]);
  await change({ sessions: [chat("a", 1), chat("b", 2)] });
  expect(offers()).toEqual([["b", "a"]]);
  m.names.wanted = false;
  await change();
  expect(offers()).toEqual([[]]);
  stop();
  expect(m.listeners.size).toBe(0);
});

it("takes back what an earlier start offered when the names are off now", async () => {
  m.names.wanted = false;
  m.state.sessions = [chat("a")];
  watchLauncherChats();
  expect(offers()).toEqual([[]]);
});

it("takes the chats of another gateway back first", async () => {
  m.state.sessions = [chat("a")];
  watchLauncherChats();
  m.origin = "https://b.test";
  await change({ sessions: [chat("other")] });
  expect(offers()).toEqual([["a"], [], ["other"]]);
  m.origin = null;
  await change({ credentialsConfigured: false }); // the list goes a moment later
  expect(offers()).toEqual([[]]);
});

it("tries again with the next list after Android refused", async () => {
  m.offered.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("busy"));
  m.state.sessions = [chat("a")];
  watchLauncherChats();
  await change();
  expect(offers()).toEqual([["a"]]); // not in a loop
  await change({ sessions: [chat("a")] });
  await change({ sessions: [chat("a")] });
  await change({ sessions: [chat("a")] });
  expect(offers()).toEqual([["a"], ["a"]]);
});
