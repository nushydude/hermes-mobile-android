import { afterEach, expect, it, vi } from "vitest";
import { readArchivedChats } from "./archivedChats";

const gateway = { origin: "https://pc.test", token: "fixture" };
const answer = (body: unknown, init?: ResponseInit) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => {
    return new Response(typeof body === "string" ? body : JSON.stringify(body), init);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());

it("reads archived chats page by page", async () => {
  const fetch = answer({
    sessions: [
      { id: "a", title: " Trip ", archived: true, last_active: 200, started_at: 100 },
      { id: "b", title: null, preview: "First line\nmore", archived: true, started_at: 90 },
      { id: "c", title: "", archived: true, last_active: null },
      { id: "a", title: "Trip", archived: true, last_active: 200 },
      { id: "open", title: "Not archived", archived: false },
      { title: "No ID", archived: true },
      null,
    ],
    total: 120,
    storage: {},
  });
  expect(await readArchivedChats(gateway, 50)).toEqual({
    chats: [
      { id: "a", title: "Trip", lastActive: 200 },
      { id: "b", title: "First line", lastActive: 90 },
      { id: "c", title: "Untitled session", lastActive: null },
    ],
    next: 100,
  });
  const [url, init] = fetch.mock.calls[0];
  const { origin, pathname, searchParams } = new URL(url);
  expect([origin, pathname]).toEqual([gateway.origin, "/api/sessions"]);
  expect(Object.fromEntries(searchParams)).toEqual({
    archived: "only",
    order: "recent",
    limit: "50",
    offset: "50",
    exclude_sources: "kanban,tool,oneshot",
  });
  expect(init).toMatchObject({ headers: { Authorization: "Bearer fixture" }, redirect: "error" });
  answer({ sessions: [], total: 100 });
  expect(await readArchivedChats(gateway, 50)).toEqual({ chats: [], next: null });
});

it("says why there is no list", async () => {
  const reason = (body: unknown, init?: ResponseInit) => {
    answer(body, init);
    return expect(readArchivedChats(gateway, 0)).rejects;
  };
  await reason("", { status: 404 }).toThrow(/version of Hermes/);
  await reason("<!doctype html>").toThrow(/version of Hermes/);
  await reason({ detail: "?" }).toThrow(/version of Hermes/);
  await reason("", { status: 401 }).toThrow(/rejected this token/);
  await reason("", { status: 500 }).toThrow(/could not list/);
  await reason({ sessions: [], storage: { default: "corrupt" } }).toThrow(/cannot read its chats/);
  vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("https://pc.test failed")));
  await expect(readArchivedChats(gateway, 0)).rejects.toThrow(/Could not reach the gateway/);
});
