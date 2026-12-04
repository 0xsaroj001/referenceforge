import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
process.chdir(root);
const mode = process.argv[2] ?? '--check';
assert(process.argv.length <= 3 && ['--check', '--deploy'].includes(mode), 'Use --check or --deploy');
const cli = 'node_modules/wrangler/bin/wrangler.js';
const profile = 'referenceforge-saroj-release';
const directory = resolve(root, 'reports/top-demand-release');
const releaseEnv = { ...process.env };
for (const name of Object.keys(releaseEnv)) {
  if (/^(?:CLOUDFLARE|CF)_(?:API_TOKEN|API_KEY|EMAIL)$/i.test(name)) delete releaseEnv[name];
}
const config = JSON.parse(await readFile('deploy/top-demand.wrangler.jsonc', 'utf8'));
assert.equal(config.name, 'referenceforge-ready');
assert.equal(config.account_id, 'e1dcbb668b638708714fa7dc660b34b5');
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, 'latest.json'), JSON.stringify({
  started_at: new Date().toISOString(), mode, completed: false
}, null, 2) + '\n');
function run(args, capture = false) {
  const result = spawnSync(process.execPath, args, {
    cwd: root, env: releaseEnv, windowsHide: true, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit'
  });
  const step = args[0] === cli ? `wrangler ${args.slice(1, args[1] === 'auth' ? 3 : 2).join(' ')}` : args[0];
  if (result.error) throw new Error(`Could not run ${step}: ${result.error.code ?? result.error.name}`);
  if (result.status === 3221225786 || result.signal === 'SIGINT') {
    throw new Error(`Release interrupted during ${step}. Start the release again from a fresh prompt.`);
  }
  if (result.status === 3221226505) throw new Error(`Windows terminated ${step} (0xC0000409). Retry from a fresh PowerShell window.`);
  assert.equal(result.status, 0, `Release failed during ${step}${result.signal ? ` (${result.signal})` : ''}`);
  return result.stdout;
}
if (mode === '--deploy') {
  // Wrangler matches profile bindings by exact directory string, even on Windows.
  const identityPath = resolve(realpathSync.native(directory), 'identity.wrangler.json');
  await writeFile(identityPath, JSON.stringify({ name: config.name, account_id: config.account_id, send_metrics: false }));
  const identity = JSON.parse(run([cli, 'whoami', '--json', '--config', identityPath], true));
  assert(identity.email === 'sarojyadav123001@gmail.com', 'Wrangler did not resolve the Saroj identity. Bind referenceforge-saroj-release to reports/top-demand-release and check whoami before deploying.');
  assert(identity.accounts?.some(account => account.id === config.account_id), 'The signed-in profile must own the ReferenceForge Cloudflare account');
}
run(['tools/prepare-sanctions-snapshot.mjs']);
run(['--test', 'test/*.test.mjs']);
run(['tools/check-mission-expansion.mjs', '--top-sources']);
const bundle = await build({
  entryPoints: ['deploy/mission-expansion-worker.mjs'], bundle: true, write: false,
  format: 'esm', platform: 'browser', external: ['node:*', 'cloudflare:workers'], metafile: true
});
const files = Object.keys(bundle.metafile.inputs);
assert(files.every(file => !/(^|\/)(research|reports|evaluator-v2|node_modules|\.git)\//.test(file)));
assert(files.every(file => !/(ACCOUNT_BINDING|AGENTS|MEMORY|CLAUDE|\.env|\.dev\.vars|credential)/i.test(file)));
run([cli, 'deploy', '--config', 'deploy/top-demand.wrangler.jsonc', '--dry-run',
  '--outdir', '../dist/top-demand-worker', '--profile', profile]);
const snapshot = JSON.parse(await readFile('dist/ofac/sanctions-snapshot.json', 'utf8'));
assert(Date.now() < snapshot.expiresAt - 300_000, 'The prepared snapshot is too close to expiry');
if (mode === '--deploy') {
  run([cli, 'deploy', '--config', 'deploy/top-demand.wrangler.jsonc', '--profile', profile, '--keep-vars']);
  run(['tools/check-mission-expansion.mjs', '--top-hosted',
    'https://referenceforge-ready.sarojyadav123001.workers.dev']);
}
await writeFile(resolve(directory, 'latest.json'), JSON.stringify({
  checked_at: new Date().toISOString(), mode, completed: true, modules: files.length, bundle_bytes: bundle.outputFiles[0].contents.length,
  source_boundary_passed: true, registry_update_executed: false, submission_executed: false
}, null, 2) + '\n');
