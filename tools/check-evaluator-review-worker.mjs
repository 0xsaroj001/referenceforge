import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const [origin, ...rest] = process.argv.slice(2);
assert(origin && !rest.length, 'Usage: node tools/check-evaluator-review-worker.mjs <origin>');
const base = new URL(origin);
assert.equal(base.pathname, '/');
assert(['127.0.0.1', 'referenceforge-h2-evaluators.sarojyadav123001.workers.dev'].includes(base.hostname),
  'Expected local test or ReferenceForge reviewer origin');
const {examples, archive_sha256: hash} = JSON.parse(await readFile(new URL('../dist/evaluator-review-data.json', import.meta.url), 'utf8'));

async function get(path, status = 200, init = {}) {
  const url = new URL(path, base);
  assert.equal(url.origin, base.origin, 'Expected same-origin path');
  const response = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(15000), ...init});
  assert.equal(response.status, status, [init.method ?? 'GET', path, response.status, response.statusText].join(' '));
  return response;
}
const post = (body, contentType = 'application/json') =>
  ({method: 'POST', headers: {'Content-Type': contentType}, body});
const landing = await (await get('/')).text();
const health = await (await get('/health')).json();
assert.deepEqual(health, {service: 'referenceforge-h2-evidence-review', status: 'ok',
  archive_sha256: hash, checked_intents: 10, public_examples: 55});
const catalog = await (await get('/catalog.json')).json();
assert.equal(catalog.release, hash);
assert.equal(catalog.intents.length, 10);
assert.equal(catalog.intents.flatMap(intent => intent.examples).length, 55);
const byId = new Map(examples.cases.map(row => [row.id, row]));
const results = [];

for (const entry of catalog.intents) {
  assert.equal(entry.runnable, '/run/' + entry.intent);
  assert(landing.includes('href="' + entry.runnable + '"'));
  const demo = await (await get(entry.runnable)).json();
  assert.equal(demo.outcome, 'accept');
  const checked = [];
  for (const example of entry.examples) {
    const row = byId.get(example.id);
    assert.equal(row.intent, entry.intent);
    assert.equal(example.expected, row.expected);
    const input = await (await get(example.input)).json();
    assert.deepEqual(input, {request: row.request, candidate: row.candidate,
      evidence: row.evidence ?? examples.unemployment_snapshot});
    const submitted = await (await get(entry.runnable, 200, post(JSON.stringify(input)))).json();
    const onClick = await (await get(example.run)).json();
    assert.equal(submitted.intent, entry.intent);
    assert.equal(submitted.outcome, row.expected, row.id);
    assert.equal(submitted.source_authenticity_verified, false);
    assert.equal(onClick.outcome, row.expected, row.id);
    assert.equal(onClick.pass, true);
    checked.push(row.id);
    byId.delete(row.id);
  }
  results.push({intent: entry.intent, runnable: new URL(entry.runnable, base).href, examples_passed: checked.length});
}
assert.equal(byId.size, 0);
const archive = '/ReferenceForge-H2-Ten-Evaluators.zip';
const downloaded = Buffer.from(await (await get(archive)).arrayBuffer());
assert.equal(createHash('sha256').update(downloaded).digest('hex'), hash);
await get(archive, 200, {method: 'HEAD'});
const route = catalog.intents[0].runnable;
await get(route, 400, post('{"request":{},"request":{},"evidence":{},"candidate":"{}"}'));
await get(route, 400, post('{"request":{},"evidence":{},"candidate":{}}'));
await get(route, 413, post('x'.repeat(65537)));
await get(route, 415, post('{}', 'text/plain'));
await get(route, 405, {method: 'PUT'});
await get(route + '?case=missing', 404);
await get('/run/UNKNOWN_INTENT', 404);
await get('/ACCOUNT_BINDING.local.json', 404);
await get('/dist/evaluator-review-data.json', 404);
console.log(JSON.stringify({origin, checked_at: new Date().toISOString(), archive_sha256: hash,
  outcomes_passed: 55, endpoints_passed: results.length, checks: results}, null, 2));
