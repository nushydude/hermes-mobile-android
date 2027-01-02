import { expect, it, vi } from "vitest";
import { longPress } from "./longPress";

it("opens from a long press and from the same action of a screen reader", () => {
  const open = vi.fn();
  const props = longPress("show message actions", open);
  expect(props.accessibilityActions).toEqual([
    { name: "longpress", label: "show message actions" },
  ]);
  props.onLongPress?.({} as never);
  props.onAccessibilityAction?.({ nativeEvent: { actionName: "longpress" } } as never);
  expect(open).toHaveBeenCalledTimes(2);
  props.onAccessibilityAction?.({ nativeEvent: { actionName: "activate" } } as never);
  expect(open).toHaveBeenCalledTimes(2);
});
