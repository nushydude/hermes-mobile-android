import { describe, expect, it } from "vitest";
import { describeBranchError, describeError } from "./describeError";

const rpc = (message: string, code: number) => Object.assign(new Error(message), { code });

describe("describeError", () => {
  it.each([
    [new Error("Enter a message before steering."), "Enter a message before steering."],
    [rpc("session is busy", 4009), "session is busy"],
    ["plain text", "plain text"],
    [{ message: "from another context" }, "from another context"],
    [rpc("method not found: x.y", -32601), "This version of Hermes does not support that."],
    [new Error("request timed out after 120s: slash.exec"), "Hermes did not answer in time."],
    [new Error("gateway not connected"), "There is no connection to Hermes."],
    [new Error("Gateway is not ready"), "There is no connection to Hermes."],
    [new Error("Gateway connection lost"), "There is no connection to Hermes."],
    [
      new Error("Calling the 'openURL' function has failed\n→ Caused by: No app can open this"),
      "No app can open this",
    ],
  ])("says %s in plain words", (error, text) => {
    expect(describeError(error)).toBe(text);
  });
  const refused = (reason: string, data: object = {}) =>
    Object.assign(new Error(reason), { code: 4001, data: { reason, ...data } });
  it.each([
    [
      refused("session_busy"),
      "Hermes is still working in this chat. Try again when it has finished.",
    ],
    [refused("runtime_draining"), "Hermes is restarting. Try again in a moment."],
    // Only the message, as an older Hermes sends it, or in another case beside other words.
    [
      rpc("session_busy", 4001),
      "Hermes is still working in this chat. Try again when it has finished.",
    ],
    [
      Object.assign(new Error("Unknown platform 'x'"), { data: { reason: "invalid_params" } }),
      "Unknown platform 'x'",
    ],
    [
      refused("storage_unavailable", { cause: "disk_full" }),
      "The disk of the PC is full, so Hermes cannot save anything.",
    ],
    // A detail that is meant for the owner, and one that is not.
    [
      refused("unsupported_command", { detail: "/x only runs in Slack." }),
      "/x only runs in Slack.",
    ],
    [refused("unsupported_command"), "This command does not work from the phone."],
    [
      refused("session_busy", { detail: "lease 4" }),
      "Hermes is still working in this chat. Try again when it has finished.",
    ],
    [refused("model_resolution_failed", { detail: "No such model" }), "No such model"],
    [refused("permission_denied"), "Hermes does not allow this from the phone."],
    [
      refused("permission_denied", { field: "subscription", detail: "resume required" }),
      "Hermes does not have this chat open for the phone. Close the app, open it and try again.",
    ],
    // Codes without words of their own can still be reported.
    [refused("chain_moved"), "Hermes refused this (chain_moved)."],
    [
      refused("invalid_params", { detail: "title: too long" }),
      "Hermes refused this (invalid_params: title: too long).",
    ],
  ])("says the refusal %s in words", (error, text) => {
    expect(describeError(error)).toBe(text);
  });
  it("says that a branch without an answer may exist", () => {
    for (const lost of ["request timed out after 120s: session.mutate", "Gateway connection lost"])
      expect(describeBranchError(new Error(lost))).toContain("may be there already");
    for (const [error, text] of [
      [new Error("Gateway is not ready"), "There is no connection to Hermes."],
      [
        refused("session_busy"),
        "Hermes is still working in this chat. Try again when it has finished.",
      ],
    ] as const)
      expect(describeBranchError(error)).toBe(text);
  });
  it("uses the fallback for an error without a message", () => {
    for (const error of [new Error(""), new Error("  "), null, undefined, {}, { message: 5 }, 5]) {
      expect(describeError(error)).toBe("Please try again.");
      expect(describeError(error, "Not saved.")).toBe("Not saved.");
    }
  });
  it("shortens what would not fit in a dialog", () => {
    expect(describeError(new Error("x".repeat(5000)))).toHaveLength(301);
  });
});
