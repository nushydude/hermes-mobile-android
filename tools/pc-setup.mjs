import { gatewayOrigin, hermesHome, tokenEntries, parseDeploymentToken, replaceDeploymentToken } from './config.mjs';
// Never print credentials or HTTP response bodies. No dependency on app tooling.
import { readFileSync, appendFileSync, existsSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const envPath = join(hermesHome(), '.env');
const key = 'HERMES_DASHBOARD_SESSION_TOKEN';
const env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
const entries = tokenEntries(env);
const newToken = () => randomBytes(32).toString('base64url');
const action = process.argv[2];
if (action === 'provision') {
  if (entries.length) {
    console.log('Session token entry already exists; preserved without displaying it.');
  } else {
    appendFileSync(envPath, `${env.endsWith('\n') || !env ? '' : '\n'}${key}=${newToken()}\n`, { mode: 0o600 });
    console.log('Generated 32-byte session token directly into Hermes .env; value hidden.');
  }
} else if (action === 'rotate') {
  try {
    rotate();
    console.log(`Replaced the token in the Hermes .env; value hidden. The old token can work until Hermes restarts.
1. Restart the gateway when no task is running: hermes gateway restart
2. Check the new token: node tools/pc-setup.mjs verify
3. Connect each phone again: npm run setup:qr`);
  } catch (error) {
    // Errors of the file system name a path, and those of replaceDeploymentToken no value.
    console.error(`Nothing was changed. ${error.message}`);
    process.exitCode = 1;
  }
} else if (action === 'verify') {
  const token = parseDeploymentToken(env);
  const base = gatewayOrigin();
  const status = await fetch(`${base}/api/status`, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  const body = await status.json();
  console.log(JSON.stringify({ route: '/api/status', status: status.status, auth_required: body.auth_required, auth_providers: body.auth_providers }));
  let passed = status.status === 200 && body.auth_required === true && JSON.stringify(body.auth_providers).includes('session-token');
  for (const authenticated of [false, true]) {
    const response = await fetch(`${base}/api/auth/me`, { headers: authenticated ? { Authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(15000), redirect: 'error' });
    console.log(JSON.stringify({ route: '/api/auth/me', authenticated, status: response.status }));
    passed &&= response.status === (authenticated ? 200 : 401);
    await response.body?.cancel();
  }
  if (!passed) process.exitCode = 1;
} else {
  throw new Error('Usage: node tools/pc-setup.mjs provision|rotate|verify');
}

// The file also has the other keys of Hermes, so it is replaced as a whole or not at all.
function rotate() {
  if (!existsSync(envPath)) throw new Error('There is no Hermes .env.');
  const target = realpathSync(envPath);
  const before = readFileSync(target);
  const text = before.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(before)) throw new Error('The Hermes .env is not UTF-8 text.');
  const draft = `${target}.rotate`;
  if (existsSync(draft)) throw new Error(`An earlier run was stopped and left its draft, which holds your keys. Delete ${draft} and try again.`);
  try {
    writeFileSync(draft, replaceDeploymentToken(text, newToken()), { mode: statSync(target).mode, flag: 'wx', flush: true });
    if (!readFileSync(target).equals(before)) throw new Error('The Hermes .env changed meanwhile. Try again.');
    renameSync(draft, target);
  } finally {
    rmSync(draft, { force: true });
  }
}
