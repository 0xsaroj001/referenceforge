// Offline build and allowlisted packaging; never signs, logs in or deploys.
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, copyFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {keccak256} from 'ethers';
import {families} from '../evaluator-v2/deterministic-family-plan.mjs';

process.chdir(resolve(import.meta.dirname, '..'));
assert.equal(process.argv.length, 2, 'This command has no deployment mode');
const root = 'dist/three-evaluators';
const sha = data => createHash('sha256').update(data).digest('hex');
const base = await readFile('wasm/comparator-v2/src/lib.rs', 'utf8');
const rustflags = '-C link-arg=--max-memory=2097152 -C link-arg=-zstack-size=65536';
function run(program, args, options = {}) {
  const result = spawnSync(program, args, {encoding: 'utf8', windowsHide: true, ...options});
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout.trim();
}
const compiler = run('rustc', ['--version']);
for (const item of families) {
  const dir = `${root}/${item.family}`, source = `${dir}/source`;
  await mkdir(source, {recursive: true}); await mkdir(`${dir}/public`, {recursive: true});
  await mkdir(`${dir}/src`, {recursive: true});
  // An executable binding, used by the endpoint to fail closed on artifact swaps.
  const code = base + `\n/// ReferenceForge endpoint family binding; not a protocol scoring input.\n#[unsafe(no_mangle)]\npub extern "C" fn referenceforge_family_id() -> i32 { ${item.id} }\n`;
  const packageName = `referenceforge-${item.slug}`;
  await writeFile(`${source}/lib.rs`, code);
  await writeFile(`${source}/Cargo.toml`, `[package]\nname = "${packageName}"\nversion = "1.0.0"\nedition = "2024"\nlicense = "MIT"\npublish = false\n[lib]\npath = "lib.rs"\ncrate-type = ["cdylib", "rlib"]\n[profile.release]\nopt-level = "s"\nlto = true\ncodegen-units = 1\npanic = "abort"\nstrip = "symbols"\n`);
  run('cargo', ['generate-lockfile', '--offline', '--manifest-path', `${source}/Cargo.toml`]);
  const args = ['build', '--offline', '--locked', '--manifest-path', `${source}/Cargo.toml`, '--release', '--target', 'wasm32-unknown-unknown', '--target-dir', `${root}/cargo/${item.family}`];
  run('cargo', args, {env: {...process.env, RUSTFLAGS: rustflags}});
  run('cargo', ['test', '--offline', '--locked', '--manifest-path', `${source}/Cargo.toml`, '--target-dir', `${root}/cargo/${item.family}`]);
  const bytes = await readFile(`${root}/cargo/${item.family}/wasm32-unknown-unknown/release/${packageName.replaceAll('-', '_')}.wasm`);
  const module = await WebAssembly.compile(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  assert.equal(new WebAssembly.Instance(module).exports.referenceforge_family_id(), item.id);
  const identity = {service: `ReferenceForge ${item.family} comparator`, family: item.family, family_id: item.id,
    concrete_intent: item.intent, scope: item.scope, artifact_sha256: sha(bytes), artifact_keccak256: keccak256(bytes),
    allocation_slots: 32, abi: 'imw_score_deterministic', network_admission_verified: false};
  await writeFile(`${dir}/public/${item.family}.wasm`, bytes);
  await writeFile(`${dir}/identity.json`, JSON.stringify(identity, null, 2) + '\n');
  await writeFile(`${dir}/examples.json`, JSON.stringify({scope:'Synthetic already-scaled comparator inputs, not source retrieval or a live mission.',
    request:'{"batch":['+item.cases.map(([t,m])=>`{"ground_truth_value":${t},"miner_value":${m},"spec":[0,0]}`).join(',')+']}',
    response:{results:item.cases.map(([, ,score])=>({score}))}},null,2)+'\n');
  for (const file of ['comparator-runnable.mjs', 'family-comparator.mjs']) await copyFile(`src/${file}`, `${dir}/src/${file}`);
  const worker = `import module from './public/${item.family}.wasm';\nimport identity from './identity.json';\nimport {createFamilyComparator} from './src/family-comparator.mjs';\nconst executor=createFamilyComparator(module,identity);\nexport default {async fetch(request,env){\nconst path=new URL(request.url).pathname;\nconst response=path==='/${item.family}.wasm'&&['GET','HEAD'].includes(request.method)?await env.ASSETS.fetch(request):await executor.fetch(request);\nconsole.log(JSON.stringify({family:identity.family,path,status:response.status}));\nreturn response;\n}};\n`;
  await writeFile(`${dir}/worker.mjs`, worker);
  await writeFile(`${dir}/wrangler.jsonc`, JSON.stringify({name: `referenceforge-${item.slug}`,
    // Keep the existing project runtime pinned: its workerd supports through 2026-10-26.
    account_id: 'e1dcbb668b638708714fa7dc660b34b5', main: 'worker.mjs', compatibility_date: '2026-10-26',
    workers_dev: true, send_metrics: false, assets: {directory: './public', binding: 'ASSETS', run_worker_first: true},
    observability: {enabled: true, head_sampling_rate: 0.1, traces: {enabled: true, head_sampling_rate: 0.1}}}, null, 2) + '\n');
  await writeFile(`${dir}/BUILD.json`, JSON.stringify({compiler, node: process.version, command: ['cargo', ...args], rustflags,
    original_core_sha256: sha(base), family_source_sha256: sha(code), sha256: sha(bytes), keccak256: keccak256(bytes),
    status: 'local_built_not_deployed', numeric_rule: 'Same documented arithmetic as original v2; no model or accuracy improvement claimed.'}, null, 2) + '\n');
  console.log(JSON.stringify({family: item.family, bytes: bytes.length, sha256: sha(bytes), keccak256: keccak256(bytes)}));
}
