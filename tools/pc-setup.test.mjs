import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDeploymentToken } from './config.mjs';

const script = fileURLToPath(new URL('./pc-setup.mjs', import.meta.url));
const KEY = 'HERMES_DASHBOARD_SESSION_TOKEN';
/** Runs an action on a synthetic Hermes home. Tells what it said and what it left in the .env. */
function run(action, content, draft) {
  const home = mkdtempSync(join(tmpdir(), 'hm-pc-setup-'));
  const env = join(home, '.env');
  try {
    if (content !== undefined) writeFileSync(env, content);
    if (draft) copyFileSync(env, join(home, draft));
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, action], { env: { ...process.env, HERMES_HOME: home }, encoding: 'utf8' });
    assert.deepEqual(readdirSync(home).filter(name => name !== '.env'), draft ? [draft] : [], 'no draft with secrets stays');
    return { status, said: stdout + stderr, left: existsSync(env) ? readFileSync(env) : undefined };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test('rotate replaces only the token and does not show it', () => {
  const before = `\ufeffNAME="Zoë"\r\n# ${KEY}=comment\r\n  export ${KEY} = 'old-synthetic'\r\nOTHER_KEY=kept # note\r\n`;
  const { status, said, left } = run('rotate', before);
  assert.equal(status, 0, said);
  const token = parseDeploymentToken(left.toString('utf8'));
  assert.match(token, /^[\w-]{43}$/);
  assert.equal(left.toString('utf8'), before.replace("'old-synthetic'", token));
  assert.ok(!said.includes(token) && !said.includes('old-synthetic'));
  assert.match(said, /old token can work until Hermes restarts/);
  const again = run('rotate', left);
  assert.notEqual(parseDeploymentToken(again.left.toString('utf8')), token);
});

test('rotate changes nothing when it cannot tell which token to replace', () => {
  for (const [content, reason] of [
    [undefined, /no Hermes \.env/],
    ['OTHER_KEY=synthetic-secret\n', /Run provision first/],
    [`${KEY}=synthetic-secret\n${KEY}=synthetic-secret\n`, /more than once/],
    [`${KEY}=file:/run/synthetic-secret\n`, /names another file/],
    [`${KEY}="file:/run/synthetic-secret"\n`, /names another file/],
    [Buffer.from(`NAME=Zo\xeb\n${KEY}=synthetic-secret\n`, 'latin1'), /not UTF-8/],
  ]) {
    const { status, said, left } = run('rotate', content);
    assert.equal(status, 1);
    assert.match(said, reason);
    assert.ok(said.startsWith('Nothing was changed.') && !said.includes('synthetic-secret'));
    assert.deepEqual(left, content === undefined ? undefined : Buffer.from(content));
  }
});

test('rotate names the draft of a run that was stopped', () => {
  const { status, said, left } = run('rotate', `${KEY}=synthetic-secret\n`, '.env.rotate');
  assert.equal(status, 1);
  assert.match(said, /^Nothing was changed\. An earlier run was stopped.*\.env\.rotate and try again/);
  assert.equal(left.toString('utf8'), `${KEY}=synthetic-secret\n`);
});

test('provision adds a token once', () => {
  const { status, said, left } = run('provision', 'OTHER_KEY=kept');
  assert.equal(status, 0);
  const token = parseDeploymentToken(left.toString('utf8'));
  assert.equal(left.toString('utf8'), `OTHER_KEY=kept\n${KEY}=${token}\n`);
  assert.ok(!said.includes(token));
  assert.deepEqual(run('provision', left).left, left);
});
