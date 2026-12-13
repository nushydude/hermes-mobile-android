import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function stripTicks(value) {
  return value.trim().replace(/^`|`$/g, "");
}

function parseCapabilityMatrix(statusMarkdown) {
  const headingMatch = /^##\s+Current capability matrix\s*$/m.exec(statusMarkdown);
  assert.ok(headingMatch, "Expected '## Current capability matrix' heading in docs/STATUS.md");

  const afterHeading = statusMarkdown.slice(headingMatch.index + headingMatch[0].length);
  const nextHeadingMatch = /^##\s+/m.exec(afterHeading);
  const section = nextHeadingMatch
    ? afterHeading.slice(0, nextHeadingMatch.index)
    : afterHeading;

  const lines = section
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|"));

  assert.ok(lines.length >= 3, "Expected Markdown table inside Current capability matrix");

  const splitRow = (line) =>
    line
      .slice(1, line.endsWith("|") ? -1 : undefined)
      .split("|")
      .map((cell) => cell.trim());

  const headers = splitRow(lines[0]);
  assert.deepEqual(headers, [
    "Capability",
    "User entry point",
    "Gateway path",
    "Status",
    "Last verified fixture/journey",
  ]);
  assert.ok(
    splitRow(lines[1]).every((cell) => /^:?-{3,}:?$/.test(cell)),
    "Expected Markdown table separator row",
  );

  return lines.slice(2).map((line) => {
    const cells = splitRow(line);
    assert.equal(cells.length, 5, `Expected 5 columns in row: ${line}`);
    return {
      capability: cells[0],
      entryPoint: cells[1],
      gatewayPath: cells[2],
      status: stripTicks(cells[3]),
      verified: cells[4],
      raw: line,
    };
  });
}

function extractRepoPaths(text) {
  const matches = text.match(/(?:app|packages|tools|docs)\/[A-Za-z0-9_.\-\/]+/g) ?? [];
  return matches.map((p) => p.replace(/[.,;:)]+$/, ""));
}

test("docs/STATUS.md defines Current capability matrix with verified paths and honest statuses", () => {
  const statusPath = join(REPO_ROOT, "docs", "STATUS.md");
  const statusMd = readFileSync(statusPath, "utf8");
  const rows = parseCapabilityMatrix(statusMd);

  const usableRows = rows.filter((r) => r.status === "Usable");
  const helperRows = rows.filter((r) => r.status === "Helper-only");

  assert.ok(usableRows.length >= 10, "Expected Usable capability rows in matrix");
  assert.equal(
    rows.length,
    usableRows.length + helperRows.length,
    "Every row Status must be exactly 'Usable' or 'Helper-only'",
  );

  for (const row of usableRows) {
    assert.ok(
      row.entryPoint.length > 0 && !/^none\b/i.test(row.entryPoint),
      `Usable row must have an active User entry point: ${row.capability}`,
    );
    assert.ok(row.verified.length > 0, `Usable row must record verification: ${row.capability}`);

    const entryPaths = extractRepoPaths(row.entryPoint);
    assert.ok(
      entryPaths.length > 0,
      `Usable row must cite at least one repo path in User entry point: ${row.capability}`,
    );

    const allRowPaths = extractRepoPaths(`${row.entryPoint} ${row.gatewayPath} ${row.verified}`);
    for (const relPath of allRowPaths) {
      assert.equal(
        existsSync(join(REPO_ROOT, relPath)),
        true,
        `Cited repo path '${relPath}' in Usable row '${row.capability}' must exist`,
      );
    }
  }

  for (const requiredHelper of [
    /attachDocument.*validateFileAttachment|validateFileAttachment.*attachDocument/,
    /streamingTts\.ts/,
    /placeTriggers\.ts/,
  ]) {
    const found = helperRows.find((r) => requiredHelper.test(r.raw));
    assert.ok(found, `Expected Helper-only row matching ${requiredHelper}`);
    assert.match(
      found.entryPoint,
      /no active UI|^none\b/i,
      `Helper-only row '${found.capability}' must state there is no active UI trigger`,
    );
    for (const relPath of extractRepoPaths(found.raw)) {
      assert.equal(
        existsSync(join(REPO_ROOT, relPath)),
        true,
        `Cited repo path '${relPath}' in Helper-only row '${found.capability}' must exist`,
      );
    }
  }
});

test("CHANGELOG.md and docs/releases/0.4.0.md preserve provenance and clarify helper-only modules", () => {
  const release040 = readFileSync(join(REPO_ROOT, "docs", "releases", "0.4.0.md"), "utf8");
  assert.match(release040, /841e91d/);
  assert.match(release040, /45e8d6b292e1c630df13a13bd7349adcac54df436d743c2711f197a1414574b6/);
  assert.match(release040, /pdf\.attach`\/`file\.attach/);
  assert.match(release040, /helper-only/i);
  assert.match(release040, /streamingTts\.ts/);
  assert.match(release040, /fileAttachments\.ts/);

  const changelog = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");
  assert.match(changelog, /^## 0\.4\.0 \(26\) - 10 December 2026 local preview/m);
  assert.match(changelog, /^## 0\.4\.3 \(29\) - 14 December 2026 local preview/m);
  assert.match(changelog, /helper-only/i);
  assert.match(changelog, /streamingTts\.ts/);
  assert.match(changelog, /attachDocument/);
});

test("edited markdown links resolve to existing files in the repository", () => {
  const editedFiles = ["docs/STATUS.md", "docs/releases/0.4.0.md", "CHANGELOG.md"];
  for (const relFile of editedFiles) {
    const fullFile = join(REPO_ROOT, relFile);
    const content = readFileSync(fullFile, "utf8");
    const linkRe = /\[[^\]]+\]\(([^)]+)\)/g;
    let match;
    while ((match = linkRe.exec(content)) !== null) {
      const target = match[1].trim();
      if (/^(https?:|mailto:|#)/i.test(target)) continue;
      const [filePart, anchorPart] = target.split("#");
      if (!filePart) continue;
      if (filePart.includes(".artifacts/")) continue; // gitignored local APKs
      const resolved = resolve(dirname(fullFile), filePart);
      assert.equal(
        existsSync(resolved),
        true,
        `Broken markdown link '${target}' in ${relFile} -> ${resolved}`,
      );
      if (anchorPart === "current-capability-matrix") {
        const linked = readFileSync(resolved, "utf8");
        assert.match(linked, /^## Current capability matrix$/m);
      }
    }
  }
});
