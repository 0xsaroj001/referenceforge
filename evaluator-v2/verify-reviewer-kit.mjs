// Standalone offline verification for the public-safe reviewer kit. Node.js 24+.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, readdir, lstat} from 'node:fs/promises';
import {resolve, relative, sep} from 'node:path';
import {spawnSync} from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8'));
assert.equal(manifest.format, 'referenceforge-evaluator-review-v1');
assert.equal(Number(process.versions.node.split('.')[0]) >= 24, true, 'Node.js 24+ is required');
async function inventory(folder) {
  const entries = [];
  for (const name of await readdir(folder)) {
    const path = resolve(folder, name), stat = await lstat(path);
    assert(!stat.isSymbolicLink(), 'Symlinks are outside the reviewer package');
    if (stat.isDirectory()) entries.push(...await inventory(path));
    else { assert(stat.isFile()); entries.push(relative(root, path).split(sep).join('/')); }
  }
  return entries;
}
assert.deepEqual((await inventory(root)).sort(), [...Object.keys(manifest.files), 'manifest.json'].sort(), 'Unexpected or missing package file');
for (const [name, expected] of Object.entries(manifest.files)) {
  assert(/^[a-zA-Z0-9_.\/-]+$/.test(name) && !name.split('/').includes('..') && !name.startsWith('/'));
  const bytes = await readFile(resolve(root, name));
  assert.equal(bytes.length, expected.bytes, 'Size mismatch: ' + name);
  assert.equal(sha(bytes), expected.sha256, 'Hash mismatch: ' + name);
}
const run = spawnSync(process.execPath, ['evaluator-v2/replay-evidence.mjs', 'examples.json'], {
  cwd: root, encoding: 'utf8', timeout: 30000, env: {...process.env, NODE_OPTIONS: ''},
});
assert.equal(run.status, 0, 'Offline evidence replay failed: ' + (run.stderr || run.error?.message));
const replay = JSON.parse(run.stdout);
assert.equal(replay.passed, replay.total);
assert.equal(replay.total, manifest.examples);
const groups = Object.groupBy(replay.rows, row => row.intent);
assert.deepEqual(Object.keys(groups).sort(), manifest.intents.slice().sort());
for (const rows of Object.values(groups)) {
  assert.deepEqual([...new Set(rows.map(row => row.expected))].sort(), ['abstain', 'accept', 'reject']);
}

const bytes = await readFile(resolve(root, 'comparator/referenceforge-comparator-v2.wasm'));
const module = await WebAssembly.compile(bytes);
assert.deepEqual(WebAssembly.Module.imports(module), []);
assert.deepEqual(WebAssembly.Module.exports(module).map(item => item.name).sort(),
  ['imw_alloc', 'imw_free', 'imw_score_deterministic', 'memory']);
const wasm = new WebAssembly.Instance(module).exports;
const pointers = Array.from({length: 32}, () => wasm.imw_alloc(16));
assert(pointers.every(pointer => pointer > 0));
assert.equal(new Set(pointers).size, 32);
assert.equal(wasm.imw_alloc(16), 0);
const set = (pointer, kind, tolerance) => {
  const memory = new DataView(wasm.memory.buffer);
  memory.setBigInt64(pointer, kind, true); memory.setBigInt64(pointer + 8, tolerance, true);
};
for (const [i, pointer] of pointers.entries()) set(pointer, 1n, BigInt(i + 1));
for (const [i, pointer] of pointers.entries()) {
  const band = BigInt(2 * (i + 1));
  assert.equal(wasm.imw_score_deterministic(100n, 101n, pointer), 10000n * (band - 1n) / band);
  wasm.imw_free(pointer, 16);
}
const pointer = wasm.imw_alloc(16), max = (1n << 63n) - 1n, min = -(1n << 63n);
const abs = x => x < 0n ? -x : x, cap = x => x > max ? max : x;
function expected(truth, value, kind, tolerance) {
  kind = BigInt.asIntN(32, kind);
  if (truth === 0n) return -1n;
  if (kind !== 1n && kind !== 2n) return truth === value ? 10000n : 0n;
  if (abs(value - truth) > max || kind === 2n && truth === min) return -1n;
  const error = kind === 1n ? abs(value - truth) : cap(abs(value - truth) * 10000n / abs(truth));
  const band = cap(tolerance * 2n);
  return tolerance <= 0n ? (error === 0n ? 10000n : 0n) : error >= band ? 0n : cap(10000n * (band - error)) / band;
}
const vectors = [];
for (const truth of [-(10n ** 18n), -1000000n, -1n, 1n, 100n, 1000000n, 10n ** 18n])
  for (const kind of [0n, 1n, 2n, 3n]) for (const tolerance of [0n, 1n, 100n])
    for (const delta of [-201n, -100n, -1n, 0n, 1n, 100n, 201n]) vectors.push([truth, truth + delta, kind, tolerance]);
for (const truth of [min, max, 0n]) for (const kind of [0n, 1n, 2n, (1n << 32n) + 1n])
  for (const tolerance of [-1n, max]) vectors.push([truth, truth === max ? min : max, kind, tolerance]);
for (const [truth, value, kind, tolerance] of vectors) {
  set(pointer, kind, tolerance);
  const score = expected(truth, value, kind, tolerance);
  assert.equal(wasm.imw_score_deterministic(truth, value, pointer), score);
  assert.equal(wasm.imw_score_deterministic(truth, value, pointer), score);
}
wasm.imw_free(pointer, 16);
console.log(JSON.stringify({pass: true, network_calls: 0, evidence_examples: replay.total,
  intents: Object.fromEntries(Object.entries(groups).map(([intent, rows]) => [intent, rows.length])),
  comparator_vectors: vectors.length, repeated_passes: 2, isolated_allocations: pointers.length,
  scope: 'Author-supplied regression examples and integer reference; not an independent quality benchmark or current network rank.'}, null, 2));
