import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('setup guidance distinguishes the reusable credential from the display timeout', () => {
  for (const path of ['../docs/architecture.md', '../PC_SETUP.md', '../SECURITY.md', './show-setup-qr.mjs', './hermes-skills/hermes-mobile-pairing/SKILL.md']) {
    const guidance = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.match(guidance, /a copy remains usable until the token is rotated or revoked/i, path);
  }
});

test('setup QR rejects captured execution before reading credentials', () => {
  const tool = fileURLToPath(new URL('./show-setup-qr.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [tool], { input: '', encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /interactive local terminal/);
});
