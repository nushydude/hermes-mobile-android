import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./archive.ps1", import.meta.url));

function folder(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hermes-archive-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** Runs a command with the archive functions loaded. Not synchronous, so that the server can answer. */
async function run(command, env = {}) {
  const child = spawn(
    "pwsh",
    ["-NoProfile", "-Command", `$ErrorActionPreference = 'Stop'; . $env:SCRIPT; ${command}`],
    { env: { ...process.env, SCRIPT, ...env }, timeout: 30_000 },
  );
  let output = "";
  child.stdout.on("data", (data) => (output += data));
  child.stderr.on("data", (data) => (output += data));
  const [status] = await once(child, "close");
  return { status, output };
}

test("a download that is damaged or cut off is replaced by the next run", async (t) => {
  const root = folder(t);
  const bytes = Buffer.alloc(50_000, "archive");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const target = join(root, "tool.zip");
  let requests = 0;
  let answer = "whole";
  const server = createServer((_request, response) => {
    requests++;
    response.writeHead(200, { "content-length": bytes.length });
    if (answer === "cut") response.write(bytes.subarray(0, 20_000), () => response.destroy());
    else response.end(answer === "wrong" ? Buffer.alloc(bytes.length, "other") : bytes);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const env = {
    URI: `http://127.0.0.1:${server.address().port}/tool.zip`,
    TARGET: target,
    SHA256: sha256,
  };
  const download = () => run("Get-VerifiedArchive $env:URI $env:TARGET $env:SHA256", env);

  for (answer of ["cut", "wrong"]) {
    const failed = await download();
    assert.notEqual(failed.status, 0, failed.output);
    assert.equal(existsSync(target), false, answer);
  }
  assert.deepEqual(readdirSync(root), []);

  // As an interrupted run of an earlier version left it, and an interrupted run of this one.
  answer = "whole";
  writeFileSync(target, bytes.subarray(0, 20_000));
  writeFileSync(`${target}.partial`, bytes.subarray(0, 10));
  const repaired = await download();
  assert.equal(repaired.status, 0, repaired.output);
  assert.match(repaired.output, /Downloading again/);
  assert.ok(readFileSync(target).equals(bytes));
  assert.deepEqual(readdirSync(root), ["tool.zip"]);

  const before = requests;
  assert.equal((await download()).status, 0);
  assert.equal(requests, before);
});

test("unpacks over what an interrupted run left, and leaves only the wanted folder", async (t) => {
  const root = folder(t);
  mkdirSync(join(root, "source", "jdk-17+1", "bin"), { recursive: true });
  writeFileSync(join(root, "source", "jdk-17+1", "bin", "javac.exe"), "compiler");
  const java = join(root, "java");
  mkdirSync(join(java, "jdk-17+1", "bin"), { recursive: true });
  writeFileSync(join(java, "jdk-17+1", "bin", "old.exe"), "incomplete");
  mkdirSync(join(java, "jdk-17+1.partial"));
  writeFileSync(join(java, "jdk-17+1.partial", "old.exe"), "incomplete");
  const result = await run(
    `Compress-Archive -Path (Join-Path $env:ROOT 'source/jdk-17+1') -DestinationPath (Join-Path $env:ROOT 'jdk.zip')
     Expand-VerifiedArchive (Join-Path $env:ROOT 'jdk.zip') 'jdk-17+1' (Join-Path $env:ROOT 'java/jdk-17+1')`,
    { ROOT: root },
  );
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(readdirSync(java), ["jdk-17+1"]);
  assert.deepEqual(readdirSync(join(java, "jdk-17+1", "bin")), ["javac.exe"]);
});
