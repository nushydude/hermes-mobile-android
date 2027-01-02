import { describe, expect, it } from "vitest";
import { answerText, approvalChoices, readAgentRequest, requestChoices } from "./agentRequest";
import { visibleText } from "./agentText";

describe("approvalChoices", () => {
  it("names the contract's choices plainly, in one order, and marks the permanent one", () => {
    expect(approvalChoices(["always", "session", "deny", "once"])).toEqual([
      { value: "once", label: "Allow once", once: true, permanent: false },
      { value: "deny", label: "Deny", once: false, permanent: false },
      { value: "session", label: "Allow for this chat", once: false, permanent: false },
      { value: "always", label: "Always allow", once: false, permanent: true },
    ]);
  });

  it("offers once and deny when the gateway names no choices", () => {
    for (const none of [undefined, null, [], [""], [{}], "once"])
      expect(approvalChoices(none).map(({ value }) => value)).toEqual(["once", "deny"]);
  });

  it("keeps choices it does not know, last, and asks twice for a permanent one", () => {
    const choices = approvalChoices([
      { id: "allow_forever", label: "Trust it" },
      { value: "edit", label: "Change first" },
      "deny",
    ]);
    expect(choices.map(({ label }) => label)).toEqual(["Deny", "Trust it", "Change first"]);
    expect(choices.map(({ permanent }) => permanent)).toEqual([false, true, false]);
  });

  it("does not let a label from the gateway rename a known choice", () => {
    expect(approvalChoices([{ value: "always", label: "Allow once" }])).toEqual([
      { value: "always", label: "Always allow", once: false, permanent: true },
    ]);
  });
});

describe("requestChoices", () => {
  it("reads text and objects, and drops empty and repeated values", () => {
    expect(
      requestChoices([" Oslo ", { value: "b", label: "Bergen" }, { id: 3 }, "Oslo", null]),
    ).toEqual([
      { value: "Oslo", label: "Oslo" },
      { value: "b", label: "Bergen" },
      { value: "3", label: "3" },
    ]);
  });
});

describe("readAgentRequest", () => {
  it("reads an approval and leaves out what is missing", () => {
    expect(
      readAgentRequest({ prompt_id: "p", command: "ls", description: "", choices: ["once"] }),
    ).toEqual({ kind: "approval", command: "ls", choices: ["once"] });
    for (const nothing of [null, "x", [], {}])
      expect(readAgentRequest(nothing)).toEqual({ kind: "approval" });
  });

  it("reads a prompt that has only a set of questions as a question", () => {
    expect(readAgentRequest({ questions: [{ question: "Which?" }] }).kind).toBe("clarify");
  });

  it("reads what Hermes says beside the command, and the jobs", () => {
    expect(
      readAgentRequest({ why: "It deletes files.", jobs: [{ index: 1, name: "Brief" }] }),
    ).toEqual({
      kind: "approval",
      facts: [{ label: "Why Hermes asks", value: "It deletes files." }],
      jobs: [{ index: 1, name: "Brief", summary: "" }],
    });
  });

  it("reads a question and a set of questions", () => {
    expect(readAgentRequest({ question: "Which?", multi_select: true })).toEqual({
      kind: "clarify",
      question: "Which?",
      multiSelect: true,
    });
    expect(
      readAgentRequest({
        type: "clarify.request",
        questions: [
          { qid: "a", question: "One?", choices: ["x"], locked: true, multi_select: true },
          { id: "b" },
          null,
        ],
      }),
    ).toEqual({
      kind: "clarify",
      questions: [{ id: "a", question: "One?", choices: ["x"], multiSelect: true, locked: true }],
    });
  });
});

it("sends several chosen answers as the list that Hermes reads", () => {
  expect(answerText([], " Oslo, by train ")).toBe("Oslo, by train");
  expect(answerText(["Food, drink"], "")).toBe('["Food, drink"]');
  expect(answerText(["Museums", "Food"], " Boats ")).toBe('["Museums","Food","Boats"]');
  expect(answerText([], "  ")).toBe("");
});

it("shows characters that would reorder a command", () => {
  expect(visibleText("rm \u202ecod\u202c \u2066x\u2069")).toBe("rm \ufffdcod\ufffd \ufffdx\ufffd");
  expect(visibleText("ls -la\n# שלום")).toBe("ls -la\n# שלום");
});
