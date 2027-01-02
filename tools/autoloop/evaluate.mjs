import { readFileSync } from "node:fs";

/**
 * Deterministic binary Keep / Can-It evaluator for Hermes Mobile autoloop batches (ADR 0017).
 * - Waits until activeDays >= 2 || sessionCount >= 8 (unless earlyAbortTriggered).
 * - No 1-retry iterate loop: each experiment in the batch is strictly `keep` or `can_it`.
 */

export const MIN_ACTIVE_DAYS = 2;
export const MIN_SESSIONS = 8;
export const MIN_IMPROVEMENT_RATIO = 0.1;

function metricValue(snapshot, metric) {
  if (!snapshot) return null;
  switch (metric) {
    case "p95SendMs":
      return snapshot.p95SendMs ?? null;
    case "p95ScreenMs":
      return snapshot.p95ScreenMs ?? null;
    case "sendFailureRatePct":
      return snapshot.sendFailureRatePct ?? null;
    case "sheetAbortRatePct":
      return snapshot.sheetAbortRatePct ?? null;
    case "frustrationPer100Sessions":
      return snapshot.frustrationPer100Sessions ?? null;
    case "errorCount":
      return snapshot.errorCount ?? null;
    default:
      return null;
  }
}

export function evaluateBatch({ batch, current, previous, frictionNotes = [] }) {
  if (!batch || !Array.isArray(batch.experiments) || batch.experiments.length === 0) {
    return { phase: "idle", verdicts: [], revertCommands: [], reasons: ["No active experiment batch."] };
  }

  if (!current) {
    return {
      phase: "wait",
      verdicts: [],
      revertCommands: [],
      reasons: [`Waiting for telemetry from build ${batch.batchId ?? "unknown"}.`],
    };
  }

  const prevCrashes = previous?.errorBoundaryCount ?? 0;
  const prevSendFails = previous?.sendFailureCount ?? 0;
  const earlyAbortReasons = [];
  if (current.errorBoundaryCount >= 3 && current.errorBoundaryCount > prevCrashes * 2) {
    earlyAbortReasons.push(`Error boundary spike (${current.errorBoundaryCount} vs ${prevCrashes}).`);
  }
  if (current.sendFailureCount >= 3 && current.sendFailureCount > prevSendFails * 2) {
    earlyAbortReasons.push(`Send failure spike (${current.sendFailureCount} vs ${prevSendFails}).`);
  }

  const negativeNotes = frictionNotes.filter(
    (note) =>
      note.status === "open" &&
      (!note.buildId || note.buildId === current.buildId) &&
      ["slow", "too_many_taps", "confusing", "broken", "clutter", "voice"].includes(note.category),
  );

  if (earlyAbortReasons.length > 0) {
    const verdicts = batch.experiments.map((exp) => ({
      id: exp.id,
      commitSha: exp.commitSha,
      decision: "can_it",
      reason: `Early abort: ${earlyAbortReasons.join(" ")}`,
    }));
    return {
      phase: "early_abort",
      verdicts,
      revertCommands: batch.experiments.map((exp) => `git revert --no-edit ${exp.commitSha}`),
      reasons: earlyAbortReasons,
    };
  }

  const ready = current.activeDays >= MIN_ACTIVE_DAYS || current.sessionCount >= MIN_SESSIONS;
  if (!ready) {
    return {
      phase: "wait",
      verdicts: [],
      revertCommands: [],
      reasons: [
        `Collecting evidence: ${current.activeDays}/${MIN_ACTIVE_DAYS} active days, ${current.sessionCount}/${MIN_SESSIONS} sessions.`,
      ],
    };
  }

  // Guardrail checks across the build
  const guardrailFailures = [];
  if (previous) {
    if (current.errorBoundaryCount > prevCrashes) {
      guardrailFailures.push(`Error boundaries increased (${current.errorBoundaryCount} > ${prevCrashes}).`);
    }
    if (current.sendFailureRatePct - previous.sendFailureRatePct >= 2) {
      guardrailFailures.push(`Send failure rate rose by ${(current.sendFailureRatePct - previous.sendFailureRatePct).toFixed(1)}pp.`);
    }
  }

  const verdicts = batch.experiments.map((exp) => {
    if (guardrailFailures.length > 0) {
      return {
        id: exp.id,
        commitSha: exp.commitSha,
        decision: "can_it",
        reason: `Guardrail failed: ${guardrailFailures.join(" ")}`,
      };
    }

    const matchingNotes = negativeNotes.filter(
      (n) => !exp.targetScreenId || n.screenId === exp.targetScreenId,
    );
    if (matchingNotes.length > 0) {
      return {
        id: exp.id,
        commitSha: exp.commitSha,
        decision: "can_it",
        reason: `Negative friction note reported on ${exp.targetScreenId ?? "active build"} (${matchingNotes.length} open).`,
      };
    }

    const before = metricValue(previous, exp.primaryMetric);
    const after = metricValue(current, exp.primaryMetric);
    if (before === null || after === null) {
      return {
        id: exp.id,
        commitSha: exp.commitSha,
        decision: "can_it",
        reason: `Missing ${exp.primaryMetric} baseline/current measurement (strict binary rule).`,
      };
    }

    if (before === 0) {
      return after === 0
        ? { id: exp.id, commitSha: exp.commitSha, decision: "can_it", reason: `Metric ${exp.primaryMetric} stayed flat at 0.` }
        : { id: exp.id, commitSha: exp.commitSha, decision: "can_it", reason: `Metric ${exp.primaryMetric} regressed from 0 to ${after}.` };
    }

    // Lower is better for all tracked latency/error/abort/frustration metrics.
    const reductionRatio = (before - after) / before;
    if (reductionRatio >= MIN_IMPROVEMENT_RATIO) {
      return {
        id: exp.id,
        commitSha: exp.commitSha,
        decision: "keep",
        reason: `${exp.primaryMetric} improved by ${(reductionRatio * 100).toFixed(1)}% (${before} -> ${after}).`,
      };
    }

    return {
      id: exp.id,
      commitSha: exp.commitSha,
      decision: "can_it",
      reason: `${exp.primaryMetric} did not improve by >=10% (${before} -> ${after}, ${(reductionRatio * 100).toFixed(1)}%).`,
    };
  });

  const revertCommands = verdicts
    .filter((v) => v.decision === "can_it" && v.commitSha)
    .map((v) => `git revert --no-edit ${v.commitSha}`);

  return {
    phase: "evaluated",
    verdicts,
    revertCommands,
    reasons: verdicts.map((v) => `${v.id}: ${v.decision} (${v.reason})`),
  };
}

if (process.argv[1]?.endsWith("evaluate.mjs") && process.argv[2]) {
  const input = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const result = evaluateBatch(input);
  console.log(JSON.stringify(result, null, 2));
}
