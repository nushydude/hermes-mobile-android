import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  addBacklogItem,
  listBacklogItems,
  updateBacklogStatus,
  validateBacklog,
} from "./backlog.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-backlog-test-"));
after(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

function fixtureFile(name = "BACKLOG.md", content = null) {
  const filePath = path.join(tempRoot, name);
  const seed =
    content ??
    [
      "# Project Backlog",
      "",
      "## Active Backlog",
      "",
      "| ID | Priority | Category | Area | Effort | Status | Title | Ref / Notes |",
      "|---|---|---|---|---|---|---|---|",
      "| BL-001 | P1 | perf | app-state | S | open | First item | note-1 |",
      "| BL-002 | P2 | cleanup | tools | M | in-progress | Second item | note-2 |",
      "",
      "## Completed",
      "",
      "| ID | Priority | Category | Area | Effort | Status | Title | Closed / Notes |",
      "|---|---|---|---|---|---|---|---|",
      "| BL-005 | P3 | arch | protocol | L | done | Prior archived id | 2026-12-01 |",
      "",
    ].join("\n");
  fs.writeFileSync(filePath, seed, "utf8");
  return filePath;
}

test("repo BACKLOG.md validates cleanly via CLI and contains valid unique items", () => {
  const result = spawnSync(process.execPath, ["tools/backlog.mjs", "check"], {
    cwd: REPO,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Backlog OK \(\d+ active, \d+ completed\)/);

  const items = listBacklogItems(path.join(REPO, "BACKLOG.md"), { status: "all" });
  assert.ok(items.length > 0, "Expected seeded items in repo BACKLOG.md");
  const ids = new Set(items.map((item) => item.id));
  assert.equal(ids.size, items.length, "Expected unique backlog IDs");
});

test("add allocates sequential max+1 ID across Active+Completed, handles empty tables, escapes pipes, sorts by priority, and rejects invalid enums", () => {
  const emptyFile = fixtureFile(
    "empty.md",
    [
      "# Project Backlog",
      "",
      "## Active Backlog",
      "",
      "| ID | Priority | Category | Area | Effort | Status | Title | Ref / Notes |",
      "|---|---|---|---|---|---|---|---|",
      "",
      "## Completed",
      "",
      "| ID | Priority | Category | Area | Effort | Status | Title | Closed / Notes |",
      "|---|---|---|---|---|---|---|---|",
      "",
    ].join("\n"),
  );
  const first = addBacklogItem(emptyFile, {
    title: "Initial item",
    priority: "P2",
    category: "feature",
    area: "app-ui",
    effort: "S",
  });
  assert.equal(first.id, "BL-001");
  assert.equal(validateBacklog(fs.readFileSync(emptyFile, "utf8")).ok, true);

  const file = fixtureFile("add.md");
  assert.throws(
    () =>
      addBacklogItem(file, {
        title: "Bad",
        priority: "P9",
        category: "perf",
        area: "app-state",
        effort: "S",
      }),
    /Invalid priority/,
  );
  assert.throws(
    () =>
      addBacklogItem(file, {
        title: "Bad",
        priority: "P1",
        category: "unknown",
        area: "app-state",
        effort: "S",
      }),
    /Invalid category/,
  );
  assert.throws(
    () =>
      addBacklogItem(file, {
        title: "Bad",
        priority: "P1",
        category: "perf",
        area: "nope",
        effort: "S",
      }),
    /Invalid area/,
  );
  assert.throws(
    () =>
      addBacklogItem(file, {
        title: "Bad",
        priority: "P1",
        category: "perf",
        area: "app-state",
        effort: "XL",
      }),
    /Invalid effort/,
  );
  assert.throws(
    () =>
      addBacklogItem(file, {
        title: "Bad",
        priority: "P1",
        category: "perf",
        area: "app-state",
        effort: "S",
        status: "done",
      }),
    /Invalid status for new active item/,
  );
  assert.throws(
    () =>
      addBacklogItem(file, {
        title: "   ",
        priority: "P1",
        category: "perf",
        area: "app-state",
        effort: "S",
      }),
    /--title is required/,
  );

  const created = addBacklogItem(file, {
    title: "Urgent A | B fix\nwith newline",
    priority: "P0",
    category: "bug",
    area: "app-ui",
    effort: "S",
    ref: "a|b",
  });
  assert.equal(created.id, "BL-006");
  const active = listBacklogItems(file);
  assert.deepEqual(
    active.map((i) => i.id),
    ["BL-006", "BL-001", "BL-002"],
  );
  assert.equal(active[0].title, "Urgent A | B fix with newline");
  assert.equal(active[0].notes, "a|b");
  assert.equal(validateBacklog(fs.readFileSync(file, "utf8")).ok, true);
});

test("list filters by status, priority, category, area, effort, search, and emits JSON via CLI", () => {
  const file = fixtureFile("list.md");
  assert.deepEqual(
    listBacklogItems(file, { priority: "P1" }).map((i) => i.id),
    ["BL-001"],
  );
  assert.deepEqual(
    listBacklogItems(file, { category: "cleanup", area: "tools" }).map((i) => i.id),
    ["BL-002"],
  );
  assert.deepEqual(
    listBacklogItems(file, { effort: "M" }).map((i) => i.id),
    ["BL-002"],
  );
  assert.deepEqual(
    listBacklogItems(file, { status: "done" }).map((i) => i.id),
    ["BL-005"],
  );
  assert.deepEqual(
    listBacklogItems(file, { status: "all", search: "archived" }).map((i) => i.id),
    ["BL-005"],
  );

  const cli = spawnSync(
    process.execPath,
    ["tools/backlog.mjs", "--file", file, "list", "--status", "all", "--priority", "P3", "--json"],
    { cwd: REPO, encoding: "utf8" },
  );
  assert.equal(cli.status, 0, cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, "BL-005");
});

test("status moves items between Active and Completed cleanly, always keeps prior notes, and validates IDs", () => {
  const file = fixtureFile("status.md");
  const closed = updateBacklogStatus(file, "bl-001", "done", {
    note: "Fixed in abc123",
    today: "2026-12-16",
  });
  assert.equal(closed.id, "BL-001");
  assert.equal(closed.status, "done");
  assert.equal(closed.notes, "note-1; 2026-12-16: Fixed in abc123");
  assert.deepEqual(
    listBacklogItems(file).map((i) => i.id),
    ["BL-002"],
  );
  assert.deepEqual(
    listBacklogItems(file, { status: "done" }).map((i) => i.id),
    ["BL-001", "BL-005"],
  );

  const closedWithoutNote = updateBacklogStatus(file, "BL-002", "wontfix", {
    today: "2026-12-17",
  });
  assert.equal(closedWithoutNote.notes, "note-2; 2026-12-17: wontfix");

  const reopened = updateBacklogStatus(file, "BL-001", "in-progress", {
    note: "Reopened",
    today: "2026-12-18",
  });
  assert.equal(reopened.status, "in-progress");
  assert.equal(reopened.notes, "note-1; 2026-12-16: Fixed in abc123; 2026-12-18: Reopened");
  assert.deepEqual(
    listBacklogItems(file).map((i) => i.id),
    ["BL-001"],
  );
  assert.equal(validateBacklog(fs.readFileSync(file, "utf8")).ok, true);

  assert.throws(() => updateBacklogStatus(file, "BAD", "done"), /Invalid backlog ID/);
  assert.throws(() => updateBacklogStatus(file, "BL-999", "done"), /not found/);
  assert.throws(() => updateBacklogStatus(file, "BL-001", "bogus"), /Invalid status/);
});

test("status notes never erase an item's reference", () => {
  const file = fixtureFile("refs.md");
  const ref = "`docs/audits/a.md` (AUD-1). `app/a.ts`";
  const { id } = addBacklogItem(file, {
    title: "Has a reference",
    priority: "P1",
    category: "security",
    area: "tools",
    effort: "S",
    ref: `${ref}.`,
  });
  const cli = (...args) =>
    spawnSync(process.execPath, ["tools/backlog.mjs", "--file", file, "status", id, ...args], {
      cwd: REPO,
      encoding: "utf8",
    });
  for (const args of [
    ["in-progress"],
    ["blocked", "--note", "Waiting for a phone check."],
    ["done", "--note", "Shipped"],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 0, result.stderr);
  }
  const [item] = listBacklogItems(file, { status: "all", search: "Has a reference" });
  assert.match(
    item.notes,
    / `app\/a\.ts`; \d{4}-\d\d-\d\d: Waiting for a phone check; \d{4}-\d\d-\d\d: Shipped$/,
  );
  assert.ok(item.notes.includes(ref));

  const bare = addBacklogItem(file, {
    title: "No reference",
    priority: "P3",
    category: "ux",
    area: "docs",
    effort: "S",
  });
  assert.equal(
    updateBacklogStatus(file, bare.id, "blocked", { note: "Why", today: "2026-12-18" }).notes,
    "2026-12-18: Why",
  );
  assert.equal(validateBacklog(fs.readFileSync(file, "utf8")).ok, true);
});

test("validateBacklog rejects duplicate IDs, invalid enums, wrong columns, missing sections, header mismatch, empty titles, and misplaced statuses", () => {
  const dup = fixtureFile(
    "dup.md",
    [
      "## Active Backlog",
      "",
      "| ID | Priority | Category | Area | Effort | Status | Title | Ref / Notes |",
      "|---|---|---|---|---|---|---|---|",
      "| BL-001 | P1 | perf | app-state | S | done | Closed in active | - |",
      "| BL-001 | P9 | badcat | badarea | XL | open | Dup and bad enums | - |",
      "| BL-002 | P1 | perf | app-state | S | open |   | - |",
      "| BL-003 | P1 | perf | app-state |",
      "",
      "## Completed",
      "",
      "| ID | Priority | Category | Area | Effort | Status | Title | Closed / Notes |",
      "|---|---|---|---|---|---|---|---|",
      "| BL-004 | P2 | bug | tools | S | open | Active in completed | - |",
    ].join("\n"),
  );
  const res = validateBacklog(fs.readFileSync(dup, "utf8"));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => /not allowed in "## Active Backlog"/.test(e)));
  assert.ok(res.errors.some((e) => /not allowed in "## Completed"/.test(e)));
  assert.ok(res.errors.some((e) => /duplicate ID "BL-001"/.test(e)));
  assert.ok(res.errors.some((e) => /invalid priority "P9"/.test(e)));
  assert.ok(res.errors.some((e) => /invalid category "badcat"/.test(e)));
  assert.ok(res.errors.some((e) => /invalid area "badarea"/.test(e)));
  assert.ok(res.errors.some((e) => /invalid effort "XL"/.test(e)));
  assert.ok(res.errors.some((e) => /title must not be empty/.test(e)));
  assert.ok(res.errors.some((e) => /expected 8 columns/.test(e)));

  const badHeader = validateBacklog(
    [
      "## Active Backlog",
      "",
      "| ID | Priority | Wrong | Area | Effort | Status | Title | Ref / Notes |",
      "|---|---|---|---|---|---|---|---|",
    ].join("\n"),
  );
  assert.equal(badHeader.ok, false);
  assert.ok(badHeader.errors.some((e) => /header mismatch/.test(e)));
  assert.ok(badHeader.errors.some((e) => /Missing required section "## Completed"/.test(e)));
});

test("CLI --help and -h exit 0 and print usage", () => {
  for (const flag of ["--help", "-h", "help"]) {
    const cli = spawnSync(process.execPath, ["tools/backlog.mjs", flag], {
      cwd: REPO,
      encoding: "utf8",
    });
    assert.equal(cli.status, 0, `${flag} failed: ${cli.stderr}`);
    assert.match(cli.stdout, /Usage:/);
    assert.match(cli.stdout, /tools\/backlog\.mjs/);
  }
});

test("CLI runs when the checkout is reached through a link", () => {
  const link = path.join(tempRoot, "linked-checkout");
  fs.symlinkSync(REPO, link, process.platform === "win32" ? "junction" : "dir");
  try {
    const cli = spawnSync(process.execPath, [path.join(link, "tools", "backlog.mjs"), "--help"], {
      encoding: "utf8",
    });
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /Usage:/);
  } finally {
    // The link itself, never what it points to.
    fs.unlinkSync(link);
  }
});
