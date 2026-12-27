import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermesHome } from './config.mjs';

// json-rpc-channel.ts and what it needs. Hermes's json-rpc-gateway.ts is not here: client.ts takes its place.
const names = ['gateway-contract.generated.ts', 'gateway-events.ts', 'gateway-canonical.ts', 'gateway-text.ts', 'reconnect-backoff.ts', 'json-rpc-channel.ts', 'gateway-failure.ts', 'gateway-liveness-policy.ts', 'user-device.ts'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const exists = path => stat(path).then(() => true, () => false);
const places = packageRoot => {
  const vendor = join(packageRoot, 'src', 'vendor');
  return { vendor, next: `${vendor}.next`, previous: `${vendor}.previous`, license: join(packageRoot, 'LICENSE.hermes') };
};
/** Where each upstream file goes, with the name it has in provenance.json. */
const copies = (home, packageRoot) => [
  ...names.map(name => ({ name, from: join(home, 'apps', 'shared', 'src', name), to: join(places(packageRoot).vendor, name) })),
  { name: 'LICENSE', from: join(home, 'LICENSE'), to: places(packageRoot).license },
];

/** The commit that has exactly the bytes of these files, or null when Git cannot name one. */
export function upstreamCommit(home) {
  // The Hermes checkout is only read: no downloads of missing objects and no index refresh.
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' };
  const git = (...args) => execFileSync('git', ['-C', home, ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    // A copy without its own .git could lie inside another repository.
    if (git('rev-parse', '--show-prefix')) return null;
    // Object names and not the status, which passes over ignored files and changed line endings.
    const paths = ['LICENSE', ...names.map(name => `apps/shared/src/${name}`)];
    if (git('rev-parse', ...paths.map(path => `HEAD:${path}`)) !== git('hash-object', '--no-filters', ...paths.map(path => join(home, path)))) return null;
    return git('rev-parse', 'HEAD');
  } catch { return null; }
}

/** Lists the files that differ from provenance.json. */
export async function provenanceMismatches(packageRoot) {
  const provenance = JSON.parse(await readFile(join(places(packageRoot).vendor, 'provenance.json'), 'utf8'));
  const wrong = [];
  for (const { name, to } of copies('', packageRoot)) {
    const bytes = await readFile(to).catch(() => null);
    if (!bytes || hash(bytes) !== provenance.sha256?.[name]) wrong.push(name);
  }
  if (provenance.commit !== null && !/^[0-9a-f]{40}$/.test(provenance.commit)) wrong.push('commit');
  return wrong;
}

/** Lists the files that differ from the Hermes checkout. */
export async function contractDrift(home, packageRoot) {
  const drift = [];
  for (const { name, from, to } of copies(home, packageRoot)) {
    const [source, copy] = [await readFile(from), await readFile(to).catch(() => null)];
    if (!copy?.equals(source)) drift.push(name);
  }
  return drift;
}

/**
 * Replaces the vendored files with those of the Hermes checkout. Everything is read and written to a
 * folder of its own first, so a run that stops leaves the old set in place, or one that the next run
 * repairs. `move` is replaced in tests.
 */
export async function syncContract(home, packageRoot, move = rename) {
  const { vendor, next, previous, license } = places(packageRoot);
  // An earlier run was stopped between the first two steps below.
  if (!(await exists(vendor)) && (await exists(previous))) await move(previous, vendor);
  // Or before the last one: the files are new and the license is still the old one.
  const waiting = join(vendor, '.license');
  if (await exists(waiting)) await move(waiting, license);
  await rm(previous, { recursive: true, force: true });
  await rm(next, { recursive: true, force: true });
  try {
    const files = [];
    for (const { name, from } of copies(home, packageRoot)) files.push({ name, bytes: await readFile(from) });
    // Local files such as session-http-mutations.ts stay.
    if (await exists(vendor)) await cp(vendor, next, { recursive: true });
    else await mkdir(next, { recursive: true });
    for (const { name, bytes } of files) if (name !== 'LICENSE') await writeFile(join(next, name), bytes);
    const commit = upstreamCommit(home);
    const sha256 = Object.fromEntries(files.map(({ name, bytes }) => [name, hash(bytes)]));
    await writeFile(join(next, 'provenance.json'), JSON.stringify({ source: 'Hermes Agent apps/shared/src', commit, sha256 }, null, 2) + '\n');
    const nextLicense = join(next, '.license');
    await writeFile(nextLicense, files.at(-1).bytes);

    const undo = [];
    const step = async (from, to) => {
      await move(from, to);
      undo.unshift(() => move(to, from));
    };
    try {
      if (await exists(vendor)) await step(vendor, previous);
      await step(next, vendor);
      await step(waiting, license);
    } catch (error) {
      for (const back of undo) await back();
      throw error;
    }
    await rm(previous, { recursive: true, force: true });
    return commit;
  } finally {
    await rm(next, { recursive: true, force: true });
  }
}

async function main(args) {
  const packageRoot = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'packages', 'hermes-protocol');
  const home = process.env.HERMES_SOURCE || join(hermesHome(), 'hermes-agent');
  if (args.includes('--verify-provenance')) {
    const wrong = await provenanceMismatches(packageRoot);
    for (const name of wrong) console.error(`Provenance mismatch: ${name}`);
    if (wrong.length) return 1;
    console.log('Hermes vendor files match provenance.json.');
    return 0;
  }
  if (args.includes('--check')) {
    const drift = await contractDrift(home, packageRoot);
    for (const name of drift) console.error(`Vendor drift: ${name}`);
    if (drift.length) return 1;
    console.log('Hermes vendor files match the checkout.');
    return 0;
  }
  const commit = await syncContract(home, packageRoot);
  console.log(commit
    ? `Copied Hermes shared files and license from commit ${commit}; run the protocol typecheck and tests.`
    : 'Copied Hermes shared files and license; run the protocol typecheck and tests. The source is not a clean Git checkout, so provenance.json names no commit.');
  return 0;
}

if (process.argv[1] && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
