// Bounded anonymous readback only: no account, wallet, upload or Engine calls.
import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {keccak256} from 'ethers';

process.chdir(resolve(import.meta.dirname, '..'));
const [output, ...extra] = process.argv.slice(2);
assert(output && !extra.length, 'Usage: node tools/check-evaluator-readiness.mjs <new-local-report.json>');
const binding = JSON.parse(await readFile('ACCOUNT_BINDING.local.json', 'utf8'));
const owner = binding.referenceforge_wallet.toLowerCase();
assert.equal(binding.required_email, 'sarojyadav123001@gmail.com');
const origin = 'https://referenceforge-comparator-v2.sarojyadav123001.workers.dev';
const artifactUrl = origin + '/referenceforge-comparator-v2.wasm';
const reviewerUrl = 'https://referenceforge-h2-reviewer.sarojyadav123001.workers.dev/ReferenceForge-H2-Evaluator-Review.zip';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function get(url, init = {}) {
  const response = await fetch(url, {...init, redirect: 'error', signal: AbortSignal.timeout(20000)});
  assert.equal(response.status, 200, 'Public readback failed: ' + url);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert(bytes.length <= 4 * 1024 * 1024, 'Unexpected public response size');
  return bytes;
}
const json = async url => JSON.parse(await get(url));
const report = {checked_at: new Date().toISOString(), pass: false,
  scope: 'Local readiness plus anonymous public readback; no signed submission, registration or current admission claim.'};
try {
  const [miner, registration, health, artifact, reviewer, old] = await Promise.all([
    json(binding.wallet_source), json('https://devnode.telegraphprotocol.com/engine/validator/v1/wasm/435'),
    json(origin + '/health'), get(artifactUrl), get(reviewerUrl),
    readFile('reports/evaluator-submission-2026-11-14/current-status.json', 'utf8').then(JSON.parse),
  ]);
  assert.equal(miner.miner.miner_address.toLowerCase(), owner);
  const entry = registration.wasm, evaluation = JSON.parse(entry.EvalDetails);
  assert.equal(entry.AuthorAddress.toLowerCase(), owner);
  assert.equal(entry.FeeAddress.toLowerCase(), owner);
  assert.equal(entry.IntentID, 'WEATHER_CHECK');
  assert.equal(entry.WasmURL, artifactUrl);
  assert.equal(entry.WasmRunnableURL, origin + '/run');
  assert.equal(artifact.length, 2322);
  assert.equal(hash(artifact), '2b56e8154600f04f6c42029c50cbf754eacb797482931fb463c11ea9435f44f0');
  assert.equal(keccak256(artifact), '0x' + entry.WasmHash);
  assert.equal(health.artifact_sha256, hash(artifact));
  assert.equal(health.artifact_keccak256, keccak256(artifact));
  assert.equal(health.allocation_slots, 32);
  assert.equal(evaluation.gate, 'comparator');
  assert.equal(evaluation.mismatches, 0);
  assert.equal(evaluation.deterministic, true);
  const score = JSON.parse(await get(origin + '/run', {method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({batch: [{ground_truth_value: 20000000, miner_value: 20000000, spec: [0, 0]},
      {ground_truth_value: 20000000, miner_value: 21000000, spec: [0, 0]}]})}));
  assert.deepEqual(score, {results: [{score: 10000}, {score: 0}]});
  report.comparator = {registration_id: 435, intent: entry.IntentID, owner, status: entry.ActivationStatus,
    registered_at: entry.RegisteredAt, updated_at: entry.UpdatedAt, evaluation,
    artifact_url: artifactUrl, runnable_url: origin + '/run', bytes: artifact.length,
    sha256: hash(artifact), keccak256: keccak256(artifact), public_smoke_pass: true,
    instruction: 'Already registered. Do not create a duplicate registration. Superseded is not a failed correctness gate.'};
  assert.equal(hash(reviewer), '91ee7c24274bae271e16c52a5194a7809980978a9fb08457f0d3611e774e3160');
  report.reviewer = {url: reviewerUrl, bytes: reviewer.length, sha256: hash(reviewer), public_readback: true};
  report.contracts = await Promise.all(old.rows.map(async row => {
    const url = 'https://devnode.telegraphprotocol.com/engine/v1/intents/' + row.intent;
    const current = await json(url);
    assert.deepEqual(current.request, row.request, 'Request contract drift: ' + row.intent);
    assert.deepEqual(current.response, row.response, 'Response contract drift: ' + row.intent);
    assert.equal(current.class, row.class, 'Intent class drift: ' + row.intent);
    return {intent: row.intent, class: current.class, request: current.request, response: current.response, source: url};
  }));
  report.adapter_pilots = [];
  for (const family of ['ONCHAIN_TX_LOOKUP', 'CORPORATE_REGISTRY_LOOKUP']) {
    const folder = 'reports/evaluator-build-2026-11-14/' + family;
    const [training, native, manifest, holdout] = await Promise.all([
      readFile(folder + '/pilot/result.json', 'utf8').then(JSON.parse),
      readFile(folder + '/pilot/executor-result.json', 'utf8').then(JSON.parse),
      readFile(folder + '/manifest.json', 'utf8').then(JSON.parse), readFile(folder + '/holdout.jsonl'),
    ]);
    assert.equal(hash(holdout), manifest.splits.holdout.sha256, 'Preserved holdout drift');
    assert.equal(native.holdout_sha256, hash(holdout));
    const total = manifest.splits.holdout.rows;
    report.adapter_pilots.push({family, submission_ready: false, verdict: training.verdict,
      dataset_gate_passed: training.dataset_gate.ok, training_report_pairs: training.n_eval,
      training_report_accuracy: training.pairwise_accuracy, length_baseline: training.length_baseline,
      beats_length_baseline: training.beats_length_baseline, failure: training.fail_reason,
      native_runtime_pairs: native.pairs, full_holdout_pairs: total,
      native_runtime_scope: native.pairs === total ? 'full recorded run; review required' : 'SMOKE ONLY; not a full runtime quality result',
      note: 'Excluded from the submission; no hosted executor or network acceptance established.'});
  }
  report.pass = true;
} catch (error) {
  report.failure = error.message; process.exitCode = 1;
}
await mkdir(resolve(output, '..'), {recursive: true});
await writeFile(output, JSON.stringify(report, null, 2) + '\n', {flag: 'wx'});
console.log(JSON.stringify({pass: report.pass, report: output, comparator_status: report.comparator?.status,
  reviewer_verified: report.reviewer?.public_readback, contracts: report.contracts?.length,
  excluded_adapters: report.adapter_pilots?.map(row => row.family), failure: report.failure}, null, 2));
