import assert from "node:assert/strict";
import { test } from "node:test";

import { review } from "./audit.mjs";

const cause = (id, name, severity) => ({
  name,
  severity,
  range: "<2",
  title: `Problem in ${name}`,
  url: `https://github.com/advisories/${id}`,
});
const only = (id, name) => [{ advisory: id, package: name, nodes: [`node_modules/${name}`] }];
const report = {
  vulnerabilities: {
    tool: { via: ["pattern"], nodes: ["node_modules/tool"] },
    pattern: {
      via: [cause("GHSA-a", "pattern", "moderate")],
      nodes: ["node_modules/pattern"],
    },
    shell: {
      via: [cause("GHSA-c", "shell", "low"), cause("GHSA-b", "shell", "critical")],
      nodes: ["node_modules/shell"],
    },
  },
};

test("reports each advisory once, the worst first, without the accepted ones", () => {
  const { open, obsolete } = review(report, only("GHSA-a", "pattern"));
  assert.deepEqual(
    open.map(({ id, package: name }) => [id, name]),
    [
      ["GHSA-b", "shell"],
      ["GHSA-c", "shell"],
    ],
  );
  assert.deepEqual(obsolete, []);
});

test("an accepted advisory covers itself only, and is reported when it no longer applies", () => {
  const accepted = only("GHSA-a", "pattern");
  const found = (id, ...nodes) => ({
    vulnerabilities: { pattern: { via: [cause(id, "pattern", "high")], nodes } },
  });
  const again = found("GHSA-z", "node_modules/pattern");
  assert.deepEqual(
    review(again, accepted).open.map(({ id }) => id),
    ["GHSA-z"],
  );
  assert.deepEqual(review(again, accepted).obsolete, accepted);

  // A second copy of the package was not looked at.
  const copies = found("GHSA-a", "node_modules/pattern", "node_modules/server/node_modules/pattern");
  assert.equal(review(copies, accepted).open.length, 1);
});

test("a run without a result is not a clean result", () => {
  assert.throws(() => review({ message: "request failed" }, []), /request failed/);
  assert.throws(() => review({}, []), /no result/);
  assert.deepEqual(review({ vulnerabilities: {} }, []), { open: [], obsolete: [] });
});
