import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseUniqueJson} from './strict-json.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => parseUniqueJson(readFileSync(join(root, file), 'utf8'));
const manifest = read('manifest.json');
assert.equal(manifest.format, 'referenceforge-evaluator-portfolio-v1');
const members = readdirSync(root, {withFileTypes: true, recursive: true}).filter(entry => !entry.isDirectory())
  .map(entry => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'));
assert.deepEqual(members.sort(), ['manifest.json', ...Object.keys(manifest.files)].sort(), 'Unexpected release members');
for (const [file, expected] of Object.entries(manifest.files)) {
  const digest = createHash('sha256').update(readFileSync(join(root, file))).digest('hex');
  assert.equal(digest, expected, 'File hash differs: ' + file);
}
const {cases} = read('examples.json');
const contracts = read('contracts.json');
const intents = [...new Set(cases.map(row => row.intent))].sort();
assert.equal(intents.length, 10);
assert.equal(cases.length, manifest.cases);
assert.deepEqual(intents, manifest.intents);
assert.deepEqual(intents, Object.keys(contracts).sort());

const run = spawnSync(process.execPath, ['evaluator-v2/replay-evidence.mjs', 'examples.json'],
  {cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 1048576});
assert.equal(run.status, 0, run.stderr || run.stdout || String(run.error));
const {rows, passed, total} = parseUniqueJson(run.stdout);
assert.equal(total, cases.length);
assert.equal(passed, total);

function shapeOutcome(raw, response) {
  try {
    const answer = parseUniqueJson(raw);
    const fields = response.fields;
    if (!answer || Array.isArray(answer) || Object.keys(answer).length !== fields.length) return 'reject';
    for (const field of fields) {
      if (!Object.hasOwn(answer, field.name)) return 'reject';
      const value = answer[field.name];
      if (field.type === 'number' || field.type === 'integer') {
        if (typeof value !== 'number' || !Number.isFinite(value) || (field.type === 'integer' && !Number.isInteger(value))) return 'reject';
        if (field.range && (value < field.range[0] || value > field.range[1])) return 'reject';
      } else if (field.type === 'bool') {
        if (typeof value !== 'boolean') return 'reject';
      } else if (field.type === 'enum') {
        if (!field.allowed.includes(value)) return 'reject';
      } else if (typeof value !== 'string' || value.length === 0) return 'reject';
    }
    return 'accept';
  } catch {
    return 'reject';
  }
}
const byIntent = Object.groupBy(rows, row => row.intent);
const baseline = Object.fromEntries(cases.map(row =>
  [row.id, shapeOutcome(row.candidate, contracts[row.intent].response)]));
const summary = intents.map(intent => {
  const subset = byIntent[intent];
  assert.equal(new Set(subset.map(row => row.expected)).size, 3, 'All three decisions must be demonstrated for ' + intent);
  return {intent, cases: subset.length, evidence_checker: subset.filter(row => row.pass).length,
    shape_only: subset.filter(row => baseline[row.id] === row.expected).length};
});
console.log(JSON.stringify({manifest_verified: true, intents: intents.length, examples: total, passed,
  baseline: 'Contract field names, types and numeric ranges only; no evidence lookup.',
  shape_only_passed: summary.reduce((sum, row) => sum + row.shape_only, 0), summary}, null, 2));
