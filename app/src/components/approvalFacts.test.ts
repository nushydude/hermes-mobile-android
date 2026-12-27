import { expect, it } from "vitest";
import { approvalFacts, approvalJobs } from "./approvalFacts";

const lines = (prompt: Record<string, unknown>) =>
  approvalFacts(prompt).map(({ label, value }) => `${label}: ${value}`);

it("says where a command runs, and what it can reach there", () => {
  const boundary = (facts: object) => ({ host: "tool_host", availability: "configured", ...facts });
  expect(lines({ runs_on: "local", boundary: boundary({ mounts: { scope: "host" } }) })).toEqual([
    "Runs on: The PC that runs Hermes",
  ]);
  expect(lines({ runs_on: "device", boundary: { availability: "unavailable" } })).toEqual([
    "Runs on: Your own computer, through Hermes Desktop. It is not connected now",
  ]);
  const paths = ["/a", "/b", "/c", "/d", "/e", "/f (read-only)", "/g (read-only)"];
  const mounts = { scope: "listed", paths, host_access: true };
  expect(
    lines({ runs_on: "docker", boundary: boundary({ mounts, network: { policy: "off" } }) }),
  ).toEqual([
    "Runs on: A Docker container that can reach files of the PC. No network",
    "Folders and files in it: \n• /a\n• /b\n• /c\n• /d\n• /e\n• 2 that it can only read",
  ]);
  const none = { scope: "listed", paths: [] };
  expect(lines({ runs_on: "docker", boundary: boundary({ mounts: none }) })).toEqual([
    "Runs on: A Docker container",
    "Folders and files in it: None",
  ]);
  expect(
    lines({
      runs_on: "modal",
      boundary: boundary({ mounts: { scope: "unknown" }, network: { policy: "on" } }),
    }),
  ).toEqual(["Runs on: modal. Hermes does not know which files it can reach. With network"]);
});

it("says what a connected service will do, and to whom", () => {
  // The agent writes these, so none may pass for words of the app, or be left out.
  const recipients = Array.from({ length: 12 }, (_, i) => `p${i}@example.test. Can be undone`);
  expect(
    lines({
      effect: { action: "send", recipients, account: "me@example.test", reversible: false },
      why: "Sending needs\n  approval.",
    }),
  ).toEqual([
    "What it does: Sends something. This cannot be undone",
    `To: ${recipients.map((address) => `\n• ${address}`).join("")}`,
    "Account: me@example.test",
    "Why Hermes asks: Sending needs approval.",
  ]);
  expect(lines({ effect: { action: "send", recipients: [], unreadable: ["bcc"] } })).toEqual([
    "What it does: Sends something",
    "To: Someone that Hermes could not name",
    "Hermes could not read: bcc",
  ]);
  expect(lines({ effect: { action: "delete", reversible: true } })).toEqual([
    "What it does: Deletes something. Can be undone",
  ]);
});

it("ignores what it does not know", () => {
  for (const prompt of [{}, { runs_on: 3, why: null, effect: "x" }, { effect: { action: "?" } }])
    expect(approvalFacts(prompt)).toEqual([]);
  expect(approvalJobs("x")).toEqual([]);
  expect(
    approvalJobs([{ index: 1, name: "A\nB", summary: "daily" }, { index: "2" }, null]),
  ).toEqual([{ index: 1, name: "A B", summary: "daily" }]);
  expect(approvalJobs([{ index: 2 }])).toEqual([{ index: 2, name: "Job 2", summary: "" }]);
});
