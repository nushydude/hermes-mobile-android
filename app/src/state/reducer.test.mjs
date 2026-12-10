import { test } from "node:test";
import assert from "node:assert/strict";
import { compactActivity, emptyChat, mergeSessions, reduceEvent, snapshotChat } from "./reducer.ts";

test("inventory merges stored aliases into live owner and preserves live fields", () => {
  const rows = mergeSessions(
    [{ id: "owner", title: "Live", running: true }],
    [{ id: "stored", resolved_id: "owner", title: "Old", cwd: "C:/work" }],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Live");
  assert.equal(rows[0].cwd, "C:/work");
});
test("inventory retains a stored pin when the live row omits it", () => {
  const rows = mergeSessions(
    [{ id: "owner", pinned: null }],
    [{ resolved_id: "owner", pinned: true }],
  );
  assert.equal(rows[0].pinned, true);
  assert.equal(
    mergeSessions([{ id: "owner", pinned: false }], [{ id: "owner", pinned: true }])[0].pinned,
    false,
  );
});
test("approval settlement removes only its matching prompt", () => {
  let chat = emptyChat();
  chat = reduceEvent(chat, { type: "approval.request", payload: { prompt_id: "a" } });
  chat = reduceEvent(chat, { type: "clarify.request", payload: { prompt_id: "b" } });
  chat = reduceEvent(chat, { type: "approval.settled", payload: { prompt_id: "a" } });
  assert.deepEqual(
    chat.prompts.map((p) => p.prompt_id),
    ["b"],
  );
});
test("rebuild discards partial stream and takes authoritative snapshot", () => {
  let chat = reduceEvent(emptyChat(), { type: "message.delta", payload: { text: "partial" } });
  chat = snapshotChat(
    { session_id: "s", messages: [{ role: "assistant", text: "saved" }], running: false },
    chat,
    true,
  );
  assert.equal(chat.liveText, "");
  assert.equal(chat.messages.length, 1);
});

test("idle resume retires a partial reply that completed offline", () => {
  let chat = reduceEvent(emptyChat(), { type: "message.delta", payload: { text: "old partial" } });
  chat = snapshotChat(
    { session_id: "s", messages: [{ role: "assistant", text: "complete" }], running: false },
    chat,
  );
  assert.equal(chat.liveText, "");
  assert.equal(chat.messages[0].text, "complete");
});

test("resume renders the supplied display projection and replaces it for an empty snapshot", () => {
  const saved = [
    { role: "user", text: "saved question", row_id: 1 },
    { role: "assistant", text: "saved answer", row_id: 2 },
  ];
  const resumed = snapshotChat({ session_id: "s", messages: [], display_messages: saved });
  assert.deepEqual(resumed.messages, saved);
  assert.deepEqual(snapshotChat({ session_id: "s", messages: [] }, resumed).messages, []);
});

test("resume retires only the pending bubble bound to the canonical user row", () => {
  const pending = [
    { submission_id: "sent", text: "Same caption", attachments: [{ path: "fixture.png" }] },
    { submission_id: "later", text: "Same caption" },
  ];
  const row = { role: "user", row_id: 1, display_metadata: { submission_id: "sent" } };
  const resumed = snapshotChat(
    {
      session_id: "s",
      display_messages: [row, { role: "assistant", display_metadata: { submission_id: "later" } }],
    },
    { ...emptyChat(), localMessages: pending },
  );
  assert.equal(resumed.messages[0], row);
  assert.deepEqual(resumed.localMessages, [pending[1]]);
});

test("idle live sessions sort before newer stored history", () => {
  const rows = mergeSessions(
    [{ id: "live", running: false, last_active_at: 1 }],
    [{ id: "history", last_active_at: 999 }],
  );
  assert.deepEqual(
    rows.map((row) => [row.id, row.is_live]),
    [
      ["live", true],
      ["history", false],
    ],
  );
});

test("reasoning deltas retain all text in one card and preserve essential events", () => {
  let chat = emptyChat();
  for (let n = 0; n < 4000; n++)
    chat = reduceEvent(chat, {
      type: n % 2 ? "thinking.delta" : "reasoning.delta",
      payload: { turn_id: "t", text: "word " },
    });
  assert.equal(chat.blocks.length, 1);
  assert.equal(chat.blocks[0].payload.text, "word ".repeat(4000));
  chat = reduceEvent(chat, {
    type: "reasoning.delta",
    payload: { turn_id: "other", text: "next" },
  });
  chat = reduceEvent(chat, { type: "notice", payload: { message: "notice" } });
  chat = reduceEvent(chat, { type: "error", payload: { message: "error" } });
  chat = reduceEvent(chat, { type: "approval.request", payload: { prompt_id: "approve" } });
  chat = reduceEvent(chat, { type: "clarify.request", payload: { prompt_id: "clarify" } });
  assert.equal(chat.blocks.length, 4);
  assert.equal(chat.prompts.length, 2);
});
test("tool progress updates one card without dropping arguments, results or image metadata", () => {
  const events = [
    {
      type: "tool.start",
      payload: { tool_id: "a", name: "terminal", args: { command: "Get-Date" } },
    },
    { type: "tool.progress", payload: { tool_id: "a", percent: 50, message: "working" } },
    { type: "notice", payload: { message: "keep" } },
    {
      type: "tool.complete",
      payload: { tool_id: "a", result_text: "done", image_path: "C:/image.png" },
    },
  ];
  const blocks = compactActivity(events);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].payload.args.command, "Get-Date");
  assert.equal(blocks[0].payload.result_text, "done");
  assert.equal(blocks[0].payload.image_path, "C:/image.png");
  assert.equal(blocks[1].type, "notice");
});

test("session info merges partial metadata without changing snapshot fences", () => {
  let chat = snapshotChat({
    session_id: "s",
    revision: 4,
    execution_generation: 2,
    last_sequence: 12,
    info: { model: "old", reasoning_effort: "low", provider: "p" },
    messages: [],
    running: false,
  });
  chat = reduceEvent(chat, {
    type: "session.info",
    payload: { model: "new", reasoning_effort: "high", running: true, pending: [{ id: "a" }] },
  });
  assert.equal(chat.snapshot.info.model, "new");
  assert.equal(chat.snapshot.info.reasoning_effort, "high");
  assert.equal(chat.snapshot.info.provider, "p");
  assert.equal(chat.snapshot.revision, 4);
  assert.equal(chat.snapshot.execution_generation, 2);
  assert.equal(chat.snapshot.last_sequence, 12);
  assert.equal(chat.running, true);
  assert.equal(chat.pending.length, 1);
  chat = reduceEvent(chat, { type: "session.info", payload: { model: "newer" } });
  assert.equal(chat.snapshot.info.reasoning_effort, "high");
  assert.equal(chat.snapshot.info.model, "newer");
  assert.equal(
    reduceEvent(emptyChat(), { type: "session.info", payload: { model: "new" } }).snapshot,
    null,
  );
});

test("tool.output_risk is intercepted, deduped by tool_id, and capped at 20", () => {
  let chat = emptyChat();
  chat = reduceEvent(chat, {
    type: "tool.output_risk",
    payload: {
      tool_id: "t1",
      name: "terminal",
      risk: "high",
      findings: ["api_key", { message: "secret_token" }],
      redacted: true,
    },
  });
  assert.equal(chat.blocks.length, 0);
  assert.equal(chat.riskAlerts.length, 1);
  assert.deepEqual(chat.riskAlerts[0], {
    id: "t1",
    toolId: "t1",
    name: "terminal",
    risk: "high",
    findings: ["api_key", "secret_token"],
    redacted: true,
  });

  // Dedupe by tool_id replaces previous entry
  chat = reduceEvent(chat, {
    type: "tool.output_risk",
    payload: {
      tool_id: "t1",
      name: "terminal",
      risk: "critical",
      findings: ["private_key"],
      redacted: false,
    },
  });
  assert.equal(chat.riskAlerts.length, 1);
  assert.equal(chat.riskAlerts[0].risk, "critical");

  // Cap at last 20
  for (let i = 2; i <= 25; i++) {
    chat = reduceEvent(chat, {
      type: "tool.output_risk",
      payload: { tool_id: `t${i}`, name: "shell", risk: "medium", findings: [] },
    });
  }
  assert.equal(chat.riskAlerts.length, 20);
  assert.equal(chat.riskAlerts[0].toolId, "t6");
  assert.equal(chat.riskAlerts[19].toolId, "t25");
});

test("todo.updated is intercepted and normalizes todos or items", () => {
  let chat = emptyChat();
  chat = reduceEvent(chat, {
    type: "todo.updated",
    payload: {
      todos: [
        { id: 1, content: "Parse diffs", status: "completed" },
        { content: "Render view", status: "in_progress" },
      ],
    },
  });
  assert.equal(chat.blocks.length, 0);
  assert.deepEqual(chat.todos, [
    { id: "1", content: "Parse diffs", status: "completed" },
    { content: "Render view", status: "in_progress" },
  ]);

  chat = reduceEvent(chat, {
    type: "todo.updated",
    payload: {
      items: ["Plain task", { id: "a", title: "Done task", done: true }],
    },
  });
  assert.deepEqual(chat.todos, [
    { content: "Plain task", status: "pending" },
    { id: "a", content: "Done task", status: "completed" },
  ]);
});

test("review.summary ignores empty text, appends trimmed summaries, and caps at 10", () => {
  let chat = emptyChat();
  chat = reduceEvent(chat, { type: "review.summary", payload: { text: "   " } });
  assert.equal(chat.reviewSummaries, undefined);

  for (let i = 1; i <= 12; i++) {
    chat = reduceEvent(chat, {
      type: "review.summary",
      sequence: i,
      payload: { text: `  Review ${i}  ` },
    });
  }
  assert.equal(chat.reviewSummaries.length, 10);
  assert.deepEqual(chat.reviewSummaries[0], { id: "3", text: "Review 3" });
  assert.deepEqual(chat.reviewSummaries[9], { id: "12", text: "Review 12" });
});

test("btw.complete and background.complete extract replies and cap at 10", () => {
  let chat = emptyChat();
  chat = reduceEvent(chat, {
    type: "btw.complete",
    payload: { id: "b1", answer: "Quick answer" },
  });
  chat = reduceEvent(chat, {
    type: "background.complete",
    payload: { task_id: "bg1", error: "Timed out" },
  });
  assert.deepEqual(chat.btwReplies, [
    { id: "b1", text: "Quick answer", ok: true, kind: "btw" },
    { id: "bg1", text: "Timed out", ok: false, kind: "background" },
  ]);

  for (let i = 3; i <= 13; i++) {
    chat = reduceEvent(chat, {
      type: "btw.complete",
      payload: { id: `b${i}`, output: `Reply ${i}`, ok: true },
    });
  }
  assert.equal(chat.btwReplies.length, 10);
  assert.equal(chat.btwReplies[0].id, "b4");
  assert.equal(chat.btwReplies[9].id, "b13");
});

test("moa events update moaStatus and clear on message.start and message.complete", () => {
  let chat = emptyChat();
  chat = reduceEvent(chat, {
    type: "moa.phase",
    payload: { phase: "propose", total: 3 },
  });
  assert.deepEqual(chat.moaStatus, { phase: "propose", total: 3 });

  chat = reduceEvent(chat, {
    type: "moa.progress",
    payload: { completed: 2, total: 3 },
  });
  assert.deepEqual(chat.moaStatus, { phase: "propose", completed: 2, total: 3 });

  chat = reduceEvent(chat, {
    type: "moa.aggregating",
    payload: {},
  });
  assert.deepEqual(chat.moaStatus, {
    phase: "propose",
    completed: 2,
    total: 3,
    aggregating: true,
  });

  chat = reduceEvent(chat, { type: "message.start", payload: {} });
  assert.equal(chat.moaStatus, null);

  chat = reduceEvent(chat, { type: "moa.aggregating", payload: { phase: "synth" } });
  assert.deepEqual(chat.moaStatus, { phase: "synth", aggregating: true });

  chat = reduceEvent(chat, { type: "message.complete", payload: { text: "Final" } });
  assert.equal(chat.moaStatus, null);
});
