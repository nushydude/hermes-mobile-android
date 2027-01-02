import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateBatch } from "./evaluate.mjs";

const batch = {
  batchId: "batch-2",
  experiments: [
    { id: "EXP-001", commitSha: "aaa111", primaryMetric: "p95SendMs", targetScreenId: "chat" },
    { id: "EXP-002", commitSha: "bbb222", primaryMetric: "sheetAbortRatePct", targetScreenId: "changes" },
  ],
};

const prev = {
  buildId: "batch-1",
  activeDays: 3,
  sessionCount: 15,
  errorBoundaryCount: 0,
  sendFailureCount: 0,
  sendFailureRatePct: 0,
  p95SendMs: 1000,
  sheetAbortRatePct: 50,
};

describe("autoloop evaluator", () => {
  it("waits until activeDays >= 2 or sessionCount >= 8", () => {
    const res = evaluateBatch({
      batch,
      previous: prev,
      current: { ...prev, buildId: "batch-2", activeDays: 1, sessionCount: 4 },
    });
    assert.equal(res.phase, "wait");
  });

  it("triggers early abort on error boundary spike", () => {
    const res = evaluateBatch({
      batch,
      previous: prev,
      current: { ...prev, buildId: "batch-2", activeDays: 1, sessionCount: 2, errorBoundaryCount: 3 },
    });
    assert.equal(res.phase, "early_abort");
    assert.equal(res.revertCommands.length, 2);
  });

  it("strictly grades keep (>=10% improvement) vs can_it (flat or negative friction note)", () => {
    const res = evaluateBatch({
      batch,
      previous: prev,
      current: {
        ...prev,
        buildId: "batch-2",
        activeDays: 2,
        sessionCount: 6,
        p95SendMs: 850,
        sheetAbortRatePct: 48,
      },
    });
    assert.equal(res.phase, "evaluated");
    assert.equal(res.verdicts[0].decision, "keep");
    assert.equal(res.verdicts[1].decision, "can_it");
    assert.deepEqual(res.revertCommands, ["git revert --no-edit bbb222"]);

    const flagged = evaluateBatch({
      batch,
      previous: prev,
      current: { ...prev, buildId: "batch-2", activeDays: 2, sessionCount: 6, p95SendMs: 800, sheetAbortRatePct: 20 },
      frictionNotes: [{ status: "open", buildId: "batch-2", screenId: "chat", category: "confusing" }],
    });
    assert.equal(flagged.verdicts[0].decision, "can_it");
    assert.equal(flagged.verdicts[1].decision, "keep");
  });
});
