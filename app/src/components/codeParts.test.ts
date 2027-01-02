import { expect, it } from "vitest";
import { codeParts } from "./codeParts";

it("colours keywords, strings and numbers and keeps the text", () => {
  const code = `const a = "one";\nreturn 12 + 'x' // it's`;
  const parts = codeParts(code);
  expect(parts.map((part) => part.text).join("")).toBe(code);
  expect(parts).toEqual([
    { text: "const", kind: "keyword" },
    { text: " a = ", kind: "plain" },
    { text: '"one"', kind: "string" },
    { text: ";\n", kind: "plain" },
    { text: "return ", kind: "keyword" },
    { text: "12", kind: "number" },
    { text: " + ", kind: "plain" },
    { text: "'x'", kind: "string" },
    { text: " // it's", kind: "plain" },
  ]);
});

it("joins neighbours of one colour", () => {
  expect(codeParts("return true 1 2")).toEqual([
    { text: "return true ", kind: "keyword" },
    { text: "1 2", kind: "number" },
  ]);
  expect(codeParts("plain words only\n\nand more")).toHaveLength(1);
  expect(codeParts("")).toEqual([]);
  expect(codeParts("  \n")).toEqual([{ text: "  \n", kind: "plain" }]);
});
