import { describe, expect, it, vi } from "vitest";
import { MobileTelemetryRecorder, type MobileTelemetryEventPayload } from "./mobileTelemetry";

describe("MobileTelemetryRecorder", () => {
  it("stays silent while disabled", async () => {
    const enqueueEvents = vi.fn(async () => 0);
    const enqueueFriction = vi.fn(async () => false);
    const recorder = new MobileTelemetryRecorder(() => 1_000, { enqueueEvents, enqueueFriction });
    recorder.trackScreen("home");
    recorder.trackFeature("voice_room");
    await recorder.flush();
    expect(enqueueEvents).not.toHaveBeenCalled();
    expect(
      await recorder.submitFrictionNote({ screenId: "home", category: "slow", note: "Slow" }),
    ).toBe(false);
    expect(enqueueFriction).not.toHaveBeenCalled();
  });

  it("records quick bounce, pogo stick, rage tap, sheet abort, and friction breadcrumbs", async () => {
    let now = 10_000;
    const batches: MobileTelemetryEventPayload[][] = [];
    let frictionPayload: Record<string, unknown> | null = null;
    const recorder = new MobileTelemetryRecorder(() => now, {
      enqueueEvents: async (json) => {
        const parsed = JSON.parse(json) as MobileTelemetryEventPayload[];
        batches.push(parsed);
        return parsed.length;
      },
      enqueueFriction: async (json) => {
        frictionPayload = JSON.parse(json) as Record<string, unknown>;
        return true;
      },
    });
    recorder.setEnabled(true);
    recorder.trackScreen("home");
    now += 1_000;
    recorder.trackScreen("chat");
    now += 1_000;
    recorder.trackScreen("home");

    recorder.trackTap("send-btn", "chat");
    recorder.trackTap("send-btn", "chat");
    recorder.trackTap("send-btn", "chat");

    recorder.trackSheetOpen("changes");
    now += 2_000;
    recorder.trackSheetClose("changes");

    await recorder.flush();
    const events = batches.flat();
    expect(events.some((e) => e.kind === "frustration" && e.subkind === "quick_bounce")).toBe(true);
    expect(events.some((e) => e.kind === "frustration" && e.subkind === "pogo_stick")).toBe(true);
    expect(events.some((e) => e.kind === "frustration" && e.subkind === "rage_tap")).toBe(true);
    expect(events.some((e) => e.kind === "sheet_abort" && e.screenId === "changes")).toBe(true);

    const ok = await recorder.submitFrictionNote({
      screenId: "changes",
      category: "confusing",
      note: "Too many options here.",
    });
    expect(ok).toBe(true);
    expect(frictionPayload?.["screenId"]).toBe("changes");
    expect(Array.isArray(frictionPayload?.["recentEvents"])).toBe(true);
  });
});
