// Reports known advisories in the locked npm packages, except those in audit-accepted.json.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const severities = ['critical', 'high', 'moderate', 'low', 'info'];

/**
 * Compares the output of `npm audit --json` with the accepted advisories. One is accepted only for
 * the copies of the package that its entry names.
 */
export function review(report, accepted) {
  if (!report?.vulnerabilities) throw new Error(report?.error?.summary || report?.message || 'npm audit gave no result');
  const found = new Map();
  for (const { via, nodes } of Object.values(report.vulnerabilities))
    for (const cause of via) {
      // A name in `via` is a package that only depends on the affected one.
      if (typeof cause === 'string') continue;
      const id = cause.url.split('/').at(-1);
      found.set(id, { id, package: cause.name, range: cause.range, severity: cause.severity, title: cause.title, url: cause.url, nodes });
    }
  const known = new Map(accepted.map(({ advisory, nodes }) => [advisory, nodes]));
  return {
    open: [...found.values()].filter(({ id, nodes }) => !nodes.every(node => known.get(id)?.includes(node)))
      .sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity)),
    // An entry that no longer applies would hide the advisory if the package came back.
    obsolete: accepted.filter(({ advisory }) => !found.has(advisory)),
  };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const accepted = JSON.parse(readFileSync(resolve(root, 'tools/audit-accepted.json'), 'utf8'));
  // A shell finds npm on every system. npm exits with 1 when there are advisories.
  // Offline, npm reports no advisories without asking the registry.
  const npm = spawnSync('npm audit --json --package-lock-only --no-offline', { cwd: root, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
  let report;
  try { report = JSON.parse(npm.stdout); } catch { throw new Error(`npm audit failed: ${npm.stderr || npm.error?.message || 'no output'}`); }
  const { open, obsolete } = review(report, accepted);
  for (const item of open) console.error(`${item.severity}: ${item.package} ${item.range}: ${item.title} (${item.url}) in ${item.nodes.join(', ')}`);
  for (const item of obsolete) console.error(`No longer reported, remove it from tools/audit-accepted.json: ${item.advisory} (${item.package})`);
  if (open.length || obsolete.length) return 1;
  console.log(`No new advisories (${accepted.length} accepted).`);
  return 0;
}

if (process.argv[1] && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) process.exitCode = main();
