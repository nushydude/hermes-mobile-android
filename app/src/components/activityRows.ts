import { showActivityEvent } from "./activityVisibility";

const obj = (value: unknown) =>
  (value && typeof value === "object" ? value : {}) as Record<string, any>;

const ids = new WeakMap<object, number>();
let lastId = 0;
/** A key for a row that has none of its own. It stays the same as long as the object does. */
export function objectKey(value: unknown): string {
  if (!value || typeof value !== "object") return String(value);
  let id = ids.get(value);
  if (id === undefined) ids.set(value, (id = ++lastId));
  return String(id);
}
function rowKey(value: unknown): string {
  const event = obj(value),
    payload = obj(event.payload);
  const turn = payload.turn_id ?? event.admission_id ?? event.execution_generation ?? "";
  const step =
    payload.tool_call_id ??
    payload.tool_id ??
    payload.id ??
    (/^(reasoning|thinking)\./.test(String(event.type))
      ? "reasoning"
      : (event.seq ?? objectKey(value)));
  return `b:${turn}:${step}`;
}

/** Where a reasoning or tool card is in the chat's activity. The card reads its text itself. */
export type ActivityRow = { key: string; kind: "activity"; index: number; value?: undefined };

/**
 * Gives the activity rows to show, as the same array until one is added or removed. New text for a
 * card arrives many times a second and changes no row.
 */
export function activityRows(showActivity: boolean) {
  let from: readonly unknown[] | undefined;
  let rows: ActivityRow[] = [];
  return (blocks: readonly unknown[] | undefined): ActivityRow[] => {
    if (blocks === from) return rows;
    from = blocks;
    const next: ActivityRow[] = [];
    blocks?.forEach((value, index) => {
      if (!showActivityEvent(value, showActivity)) return;
      const key = rowKey(value),
        row = rows[next.length];
      next.push(row?.key === key && row.index === index ? row : { key, kind: "activity", index });
    });
    if (next.length !== rows.length || next.some((row, i) => row !== rows[i])) rows = next;
    return rows;
  };
}
