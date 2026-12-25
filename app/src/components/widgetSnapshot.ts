import { missionControlNative, type MissionControlSnapshotPayload } from "./missionControlNative";

type Status = Omit<MissionControlSnapshotPayload, "updatedAtMs" | "snapshotEpoch">;
/** The widget calls a status old after 15 minutes. A running app repeats an unchanged one before. */
export const REPEAT_MS = 5 * 60_000;

let shown = "";
let repeat: ReturnType<typeof setTimeout> | undefined;
let lastEpoch = 0;
/** Android ignores a lower number than the last one it saved, also when that was before a restart. */
const nextEpoch = () => (lastEpoch = Math.max(lastEpoch + 1, Date.now()));

function show(key: string, send: () => Promise<void>) {
  clearTimeout(repeat);
  shown = key;
  void send().catch(() => {});
}
/** Shows a status in the widget and the Quick Settings tile. `endpoint` tells gateways apart. */
export function showInWidget(endpoint: number, status: Status) {
  const key = JSON.stringify([endpoint, status]);
  if (!missionControlNative.available || key === shown) return;
  const send = () =>
    show(key, () => {
      repeat = setTimeout(send, REPEAT_MS);
      return missionControlNative.updateSnapshot({
        ...status,
        updatedAtMs: Date.now(),
        snapshotEpoch: nextEpoch(),
      });
    });
  send();
}
/** For a gateway that is no longer connected. */
export function clearWidget() {
  if (!missionControlNative.available || shown === "cleared") return;
  show("cleared", () => missionControlNative.clearSnapshot({ snapshotEpoch: nextEpoch() }));
}
/** When nothing follows the status any more. The widget then says how old its status is. */
export function stopWidgetUpdates() {
  clearTimeout(repeat);
  shown = "";
}
