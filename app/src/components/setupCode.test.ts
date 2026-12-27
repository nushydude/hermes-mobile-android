import { expect, it } from "vitest";
import { readSetupCode } from "./setupCode";

const code = { version: 1, baseUrl: "https://desktop.example.ts.net:9120", token: "synthetic" };

it("reads the code of the PC and nothing else", () => {
  expect(readSetupCode(JSON.stringify(code))).toEqual({
    baseUrl: code.baseUrl,
    token: code.token,
  });
  for (const other of [
    "https://desktop.example.ts.net:9120",
    "null",
    "[]",
    ...[
      { version: 2 },
      { token: "" },
      { token: 5 },
      { baseUrl: "http://desktop.example.ts.net" },
      { baseUrl: "desktop" },
      { baseUrl: null },
      { baseUrl: [code.baseUrl] },
    ].map((change) => JSON.stringify({ ...code, ...change })),
  ])
    expect(readSetupCode(other)).toBeNull();
});
