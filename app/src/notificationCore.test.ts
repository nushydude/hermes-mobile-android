import { describe, expect, it } from "vitest";
import {
  canDenyFromAlert,
  isSettled,
  eventKey,
  offersDeny,
  routeFromUrl,
  sessionFromUrl,
  sessionUrl,
} from "./notificationCore";
describe("notification safety", () => {
  it("round trips opaque session IDs and rejects unrelated or credential-bearing URLs", () => {
    expect(sessionFromUrl(sessionUrl("a/b ?"))).toBe("a/b ?");
    for (const url of [
      "https://session/a",
      "hermesmobile://session/a?token=x",
      "hermesmobile://user@session/a",
      "hermesmobile://session/a/b",
      "hermesmobile://session/%00",
    ])
      expect(sessionFromUrl(url)).toBeNull();
  });
  it("parses session, inbox, and ops deep links while rejecting invalid URLs", () => {
    expect(routeFromUrl(sessionUrl("sess-1"))).toEqual({ kind: "session", sessionId: "sess-1" });
    expect(routeFromUrl(sessionUrl("a/b ?"))).toEqual({ kind: "session", sessionId: "a/b ?" });
    expect(routeFromUrl("hermesmobile://inbox")).toEqual({ kind: "inbox" });
    expect(routeFromUrl("hermesmobile://inbox/")).toEqual({ kind: "inbox" });
    expect(routeFromUrl("hermesmobile://ops")).toEqual({ kind: "ops" });
    expect(routeFromUrl("hermesmobile://ops/")).toEqual({ kind: "ops" });
    for (const url of [
      "https://inbox",
      "hermesmobile://inbox/extra",
      "hermesmobile://ops?tab=1",
      "hermesmobile://ops#section",
      "hermesmobile://user@inbox",
      "hermesmobile://unknown",
      "hermesmobile://session/",
      "hermesmobile://session/a/b",
      "hermesmobile://session/%00",
      "not a url",
    ])
      expect(routeFromUrl(url)).toBeNull();
  });
  it("keys event replay by endpoint, session, epoch and sequence", () => {
    const event = { session_id: "s", replay_epoch: "e", seq: 3 };
    expect(eventKey("https://one", event)).toBe(eventKey("https://one", { ...event }));
    expect(eventKey("https://two", event)).not.toBe(eventKey("https://one", event));
    expect(eventKey("https://one", { ...event, seq: undefined })).toBeNull();
  });
  it("denies only a freshly offered request for the same origin and generation", () => {
    const data = { origin: "https://one", session: "s", prompt: "p", generation: "4" };
    const snap = {
      session_id: "s",
      execution_generation: 4,
      prompts: [{ prompt_id: "p", choices: ["once", "deny", "always"] }],
    };
    const withPrompt = (prompt: object) => ({
      ...snap,
      prompts: [{ prompt_id: "p", choices: ["deny"], ...prompt }],
    });
    expect(canDenyFromAlert(data, "https://one", snap)).toBe(true);
    expect(canDenyFromAlert(data, "https://two", snap)).toBe(false);
    expect(canDenyFromAlert(data, "https://one", { ...snap, execution_generation: 5 })).toBe(false);
    expect(canDenyFromAlert(data, "https://one", { ...snap, prompts: [] })).toBe(false);
    expect(canDenyFromAlert(data, "https://one", withPrompt({}))).toBe(true);
    expect(canDenyFromAlert(data, "https://one", withPrompt({ choices: ["once"] }))).toBe(false);
    expect(canDenyFromAlert(data, "https://one", withPrompt({ question: "?" }))).toBe(false);
  });
  it("tells a settled request from one that cannot be checked", () => {
    const data = { origin: "https://one", session: "s", prompt: "p", generation: "4" };
    const snap = { session_id: "s", execution_generation: 4, prompts: [{ prompt_id: "p" }] };
    expect(isSettled(data, snap)).toBe(false);
    expect(isSettled(data, { ...snap, prompts: [] })).toBe(true);
    expect(isSettled(data, { ...snap, execution_generation: 5 })).toBe(true);
    expect(isSettled(data, { ...snap, execution_generation: undefined })).toBe(false);
    expect(isSettled(data, { ...snap, prompts: undefined })).toBe(false);
    expect(isSettled(data, { ...snap, session_id: "other", prompts: [] })).toBe(false);
    expect(isSettled(data, undefined)).toBe(false);
  });
  it("recognises an offered Deny in each choice shape", () => {
    expect(offersDeny(["once", "deny"])).toBe(true);
    expect(offersDeny([{ value: "deny", label: "No" }])).toBe(true);
    expect(offersDeny([{ id: "once" }, null, 3])).toBe(false);
    expect(offersDeny(undefined)).toBe(false);
  });
});
