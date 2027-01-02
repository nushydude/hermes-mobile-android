import { describe, expect, it } from "vitest";
import type { SecureRequest } from "../types";
import { emptyChat } from "../state/reducer";
import { describeSecureRequest, secureRequestChat } from "./secureRequest";

const request = (
  method: SecureRequest["method"],
  params: Record<string, unknown>,
): SecureRequest => ({ id: 1, method, params });

describe("secureRequestChat", () => {
  const chat = (title?: string) => ({ ...emptyChat(), snapshot: { info: { title } } as any });
  const state = {
    sessions: [{ id: "a", title: "Server upkeep" }, { id: "untitled" }],
    chats: { a: chat("Older title"), b: chat("Not listed yet"), c: chat() },
  };
  it.each([
    ["a", "Server upkeep"],
    ["b", "Not listed yet"],
    ["c", "Untitled chat"],
    ["untitled", "Untitled chat"],
    ["gone", "A chat that is not in your list"],
    [undefined, "A chat that is not in your list"],
  ])("names the chat %s", (session_id, name) => {
    expect(secureRequestChat(request("sudo", { session_id }), state)).toBe(name);
  });
});

describe("describeSecureRequest", () => {
  it("shows the command, name or site with the agent's message", () => {
    expect(describeSecureRequest(request("sudo", { command: " sudo ls " }))).toEqual({
      heading: "PC password requested",
      field: "PC password",
      details: [{ label: "Command", value: "sudo ls", code: true }],
    });
    expect(
      describeSecureRequest(request("secret", { env_var: "API_KEY", prompt: "For the map" })),
    ).toEqual({
      heading: "Secret requested",
      field: "Value",
      details: [
        { label: "Name", value: "API_KEY", code: true },
        { label: "Message from the agent", value: "For the map" },
      ],
    });
    expect(
      describeSecureRequest(request("vault.code", { site: "example.test", hint: "Sent by text" })),
    ).toEqual({
      heading: "2FA code requested",
      field: "Code",
      details: [
        { label: "Site", value: "example.test" },
        { label: "Message from the agent", value: "Sent by text" },
      ],
    });
  });
  it("keeps agent text from hiding or reordering what follows", () => {
    const command = "sudo true\n\n \r\n\nCHAT\n\tServer upkeep\u202e";
    expect(describeSecureRequest(request("sudo", { command })).details[0].value).toBe(
      "sudo true\nCHAT\n\tServer upkeep\ufffd",
    );
    const { details } = describeSecureRequest(
      request("vault.code", { site: "a.test\n\nCHAT\nb", hint: "x" }),
    );
    expect(details[0].value).toBe("a.test CHAT b");
    const state = { sessions: [{ id: "a", title: "One\n\nCOMMAND" }], chats: {} };
    expect(secureRequestChat(request("sudo", { session_id: "a" }), state)).toBe("One COMMAND");
  });
  it("says so when a password request does not name its command", () => {
    for (const command of [undefined, null, "", "  ", 7])
      expect(describeSecureRequest(request("sudo", { command })).details).toEqual([
        { label: "Command", value: "Hermes did not say which command needs it." },
      ]);
  });
  it("omits missing and malformed optional fields", () => {
    expect(describeSecureRequest(request("vault.code", { site: null, hint: {} })).details).toEqual(
      [],
    );
    expect(describeSecureRequest(request("secret", {})).details).toEqual([]);
  });
});
