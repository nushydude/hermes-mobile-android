import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  update: vi.fn(async (_status: any) => {}),
  clear: vi.fn(async (_options: any) => {}),
}));
vi.mock("./missionControlNative", () => ({
  missionControlNative: { available: true, updateSnapshot: m.update, clearSnapshot: m.clear },
}));

const START = 1_800_000_000_000;
const MINUTE = 60_000;
const status = {
  runningCount: 1,
  attentionCount: 0,
  subagentCount: 0,
  processCount: 0,
  delegationPaused: false,
  connection: "online",
  headline: "",
};
let widget: typeof import("./widgetSnapshot");
const start = async () => {
  vi.resetModules();
  widget = await import("./widgetSnapshot");
};
const minutes = () => m.update.mock.calls.map(([sent]) => (sent.updatedAtMs - START) / MINUTE);
beforeEach(async () => {
  vi.useFakeTimers({ now: START });
  m.update.mockClear();
  m.clear.mockClear();
  await start();
});
afterEach(() => vi.useRealTimers());

it("repeats an unchanged status during a long task, so that it does not look old", () => {
  widget.showInWidget(1, status);
  vi.advanceTimersByTime(MINUTE);
  widget.showInWidget(1, { ...status });
  vi.advanceTimersByTime(29 * MINUTE);
  expect(minutes()).toEqual([0, 5, 10, 15, 20, 25, 30]);
  expect(m.update.mock.calls.at(-1)![0]).toMatchObject(status);
});

it("sends a change at once and repeats only the newest status", () => {
  widget.showInWidget(1, status);
  vi.advanceTimersByTime(2 * MINUTE);
  widget.showInWidget(1, { ...status, runningCount: 2 });
  vi.advanceTimersByTime(6 * MINUTE);
  expect(minutes()).toEqual([0, 2, 7]);
  expect(m.update.mock.calls.at(-1)![0].runningCount).toBe(2);
});

it("stops when the app is signed out or no screen follows the status", () => {
  widget.showInWidget(1, status);
  widget.clearWidget();
  widget.clearWidget();
  vi.advanceTimersByTime(20 * MINUTE);
  expect(m.update).toHaveBeenCalledTimes(1);
  expect(m.clear).toHaveBeenCalledTimes(1);

  widget.showInWidget(2, status);
  widget.stopWidgetUpdates();
  vi.advanceTimersByTime(20 * MINUTE);
  expect(m.update).toHaveBeenCalledTimes(2);
  widget.showInWidget(2, status);
  expect(m.update).toHaveBeenCalledTimes(3);
});

it("numbers its messages higher than before, also after the app restarted", async () => {
  widget.showInWidget(1, status);
  widget.showInWidget(1, { ...status, runningCount: 2 });
  widget.clearWidget();
  const before = m.clear.mock.calls[0][0].snapshotEpoch;
  const sent = m.update.mock.calls.map(([{ snapshotEpoch }]) => snapshotEpoch);
  expect(sent[1]).toBeGreaterThan(sent[0]);
  expect(before).toBeGreaterThan(sent[1]);
  vi.advanceTimersByTime(1000);
  await start();
  widget.showInWidget(1, status);
  expect(m.update.mock.calls.at(-1)![0].snapshotEpoch).toBeGreaterThan(before);
});
