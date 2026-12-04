import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {UNEMPLOYMENT_INTENT} from './unemployment-evidence.mjs';
import {parseUniqueJson} from './strict-json.mjs';
import {evaluateEvidence} from './evidence-checkers.mjs';

const path = process.argv[2];
assert(path && process.argv.length === 3, 'Usage: node evaluator-v2/replay-evidence.mjs <case-file.json>');
const bytes = await readFile(path);
assert(bytes.length <= 8 * 1024 * 1024, 'Case file exceeds the replay limit');
const {cases, unemployment_snapshot} = parseUniqueJson(bytes.toString('utf8'));
assert(Array.isArray(cases) && cases.length > 0 && cases.length <= 500, 'Expected 1 to 500 cases');
const ids = new Set();
const rows = cases.map(item => {
  assert(typeof item.id === 'string' && !ids.has(item.id), 'Duplicate or missing case ID');
  ids.add(item.id);
  assert(['accept', 'reject', 'abstain'].includes(item.expected), 'Unsupported expected outcome');
  const evidence = item.intent === UNEMPLOYMENT_INTENT && item.evidence === undefined ? unemployment_snapshot : item.evidence;
  const result = evaluateEvidence(item.intent, {...item, evidence});
  const observed = result.outcome;
  return {id: item.id, intent: item.intent, expected: item.expected, observed, pass: observed === item.expected,
    ...(result.refusal ? {refusal: result.refusal} : {}),
    ...(result.reason ? {reason: result.reason} : {}),
    ...(result.reasons?.length ? {reasons: result.reasons} : {}),
    ...(result.station_id ? {station: result.station_id} : {})};
});
const passed = rows.filter(row => row.pass).length;
console.log(JSON.stringify({passed, total: rows.length, rows}, null, 2));
if (passed !== rows.length) process.exitCode = 1;
