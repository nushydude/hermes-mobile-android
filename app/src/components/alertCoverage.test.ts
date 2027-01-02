import { expect, it } from "vitest";
import { alertCoverage } from "./alertCoverage";

it("says which chats alert, and does not promise checks that the gateway cannot answer", () => {
  expect(alertCoverage(null)).toContain("within about 2 minutes");
  expect(alertCoverage(true)).toBe(alertCoverage(null));
  expect(alertCoverage(false)).toContain("only through PC alerts");
  expect(alertCoverage(false)).not.toContain("minutes");
});
