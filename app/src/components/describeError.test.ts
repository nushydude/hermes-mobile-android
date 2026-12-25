import { describe, expect, it } from "vitest";
import { describeError } from "./describeError";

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
