import { expect, it } from "vitest";
import { addBackStep, nextOrder, pressBack } from "./backStack";

it("closes what opened last, whatever the order of registration", () => {
  const closed: string[] = [];
  const step = (name: string, order: number) => {
    const remove = addBackStep({
      order,
      close: () => {
        closed.push(name);
        remove();
      },
    });
    return remove;
  };
  expect(pressBack()).toBe(false); // Android leaves the app
  const screen = nextOrder();
  const sheet = nextOrder();
  step("step in the sheet", nextOrder());
  step("sheet", sheet);
  step("screen", screen);
  const other = step("closed by a button", nextOrder());
  other();
  expect([pressBack(), pressBack(), pressBack(), pressBack()]).toEqual([true, true, true, false]);
  expect(closed).toEqual(["step in the sheet", "sheet", "screen"]);
});
