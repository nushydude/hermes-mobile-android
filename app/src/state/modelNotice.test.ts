import { expect, it } from "vitest";
import { modelNotice } from "./modelNotice";
import { emptyChat, reduceEvent, snapshotChat } from "./reducer";

const question = {
  operation: "model",
  status: "confirmation_required",
  confirm: "token-1",
  confirm_message: " This model costs more. ",
  target_model: "big-model",
  payload: { model: "big", provider: "lab", reasoning: "high" },
  committed_model: "small-model",
};

it("keeps what the change is repeated with", () => {
  expect(modelNotice(undefined, question)).toEqual({
    ask: { model: "big", provider: "lab", reasoning: "high", confirm: "token-1" },
    text: "Change the model to big-model?",
    detail: "This model costs more.",
    current: "small-model",
  });
  expect(modelNotice(undefined, { ...question, confirm: undefined })).toBeUndefined();
});

it("does not ask again what was dismissed, until the question is a new one", () => {
  const dismissed = { ...modelNotice(undefined, question)!, dismissed: true };
  expect(modelNotice(dismissed, question)).toBe(dismissed);
  const next = modelNotice(dismissed, { ...question, confirm: "token-2" });
  expect(next?.dismissed).toBeUndefined();
  expect(next?.ask?.confirm).toBe("token-2");
});

it("says why a change was refused", () => {
  const refused = { operation: "model", status: "refused", target_model: "big", model: "small" };
  expect(modelNotice(undefined, { ...refused, reason: "provider_reauth_required" })).toEqual({
    text: "The model was not changed to big.",
    detail: "Sign in to the provider of the model again on the PC.",
    current: "small",
  });
  const failed = { ...refused, reason: "model_resolution_failed", detail: "No such model." };
  expect(modelNotice(undefined, failed)?.detail).toBe("No such model.");
  const level = {
    operation: "reasoning",
    status: "refused",
    reason: "reasoning_resolution_failed",
  };
  const kept = modelNotice(undefined, level)!;
  expect(kept.text).toBe("The reasoning level was not changed.");

  // Hermes tells the events of a running turn once more when the chat is opened.
  const dismissed = { ...modelNotice(undefined, failed)!, dismissed: true };
  expect(modelNotice(dismissed, failed)).toBe(dismissed);
  expect(modelNotice(dismissed, { ...failed, target_model: "other" })?.dismissed).toBeUndefined();

  // Both kinds of news fit in one notice, in either order.
  const news = `${kept.text} ${kept.detail}`;
  const asked = modelNotice(undefined, question)!;
  expect(modelNotice(asked, level)).toEqual({ ...asked, level: news });
  expect(modelNotice(kept, question)).toEqual({ ...asked, level: news });
  expect(modelNotice(kept, failed)).toMatchObject({ detail: "No such model.", level: news });
  expect(modelNotice({ ...asked, dismissed: true }, level)).toEqual(kept);
});

it("goes away with another choice, and only then", () => {
  const update = (payload: object) => ({ type: "session.updated", payload }) as any;
  const asked = reduceEvent(emptyChat(), update(question));
  expect(asked.modelNotice?.ask?.confirm).toBe("token-1");
  for (const other of [
    { title: "Renamed" },
    { operation: "rename", status: "applied" },
    { operation: "reasoning", status: "applied" },
  ])
    expect(reduceEvent(asked, update(other)).modelNotice).toBe(asked.modelNotice);
  const applied = update({ operation: "model", model: "small-model" });
  expect(reduceEvent(asked, applied).modelNotice).toBeUndefined();

  const snapshot = { session_id: "s", execution_generation: 1 } as any;
  // Events may be missing, so it may be answered already. Hermes asks again if it is not.
  expect(snapshotChat(snapshot, asked).modelNotice).toBeUndefined();
  const modelNotice = { ...asked.modelNotice!, dismissed: true };
  expect(snapshotChat(snapshot, { ...asked, modelNotice }).modelNotice).toBe(modelNotice);
});
