import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {keccak256} from 'ethers';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const hexDigest = /^[0-9a-f]{64}$/;
const sampleTokens = [4118, 17526, 27, 187, 18658, 436, 13814, 1818];

function remoteUrl(value) {
  const url = new URL(value);
  assert(url.protocol === 'https:' && !url.username && !url.password && !url.hash,
    'The public package and scoring URLs must be HTTPS without credentials or fragments');
  return url;
}

function makeBatch(maxTokens) {
  return Array.from({length: 30}, (_, index) => {
    const length = index < 15 ? maxTokens : Math.min(12 + index, maxTokens);
    const tokens = Array.from({length}, (_, offset) =>
      sampleTokens[(index + offset * (1 + Math.floor(index / 8))) % sampleTokens.length]);
    tokens[0] = 50281;
    if (length > 1) tokens[length - 1] = 50282;
    return {tokens};
  });
}

export function readJudgmentHeader(packageBytes) {
  assert(packageBytes.length > 8, 'Expected a safetensors file');
  const headerSize = Number(packageBytes.readBigUInt64LE(0));
  assert(headerSize > 0 && headerSize <= 1024 * 1024 && headerSize + 8 < packageBytes.length,
    'Invalid safetensors header length');
  const header = JSON.parse(packageBytes.toString('utf8', 8, 8 + headerSize)).__metadata__;
  assert.equal(header.abi, 'lora-v1');
  assert.equal(header.format_version, '1');
  assert(['judgment', 'hybrid'].includes(header.class), 'Expected a learned adapter');
  assert.match(header.foundation_hash, hexDigest);
  assert.match(header.tokenizer_hash, hexDigest);
  assert.match(header.intent, /^[A-Z][A-Z0-9_]+$/);
  const maxTokens = Number(header.max_tokens);
  assert(Number.isInteger(maxTokens) && maxTokens >= 1 && maxTokens <= 512);
  return {header, maxTokens};
}

async function verifyDownload(url, expected, fetchResponse) {
  const response = await fetchResponse(url, {redirect: 'error', signal: AbortSignal.timeout(120_000)});
  if (response.status !== 200) await response.body?.cancel();
  assert.equal(response.status, 200, 'Public package download must return 200');
  let offset = 0;
  for await (const bytes of response.body) {
    const end = offset + bytes.length;
    assert(end <= expected.length && expected.subarray(offset, end).equals(bytes),
      'Public package bytes differ from the local package');
    offset = end;
  }
  assert.equal(offset, expected.length, 'Public package download is incomplete');
}

async function readBatchScores(url, request, fetchResponse) {
  const start = performance.now();
  const response = await fetchResponse(url, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(request), redirect: 'error', signal: AbortSignal.timeout(720_000),
  });
  if (response.status !== 200) await response.body?.cancel();
  assert.equal(response.status, 200, 'Scoring request must return 200');
  const chunks = [];
  let size = 0;
  for await (const bytes of response.body) {
    size += bytes.length;
    assert(size <= 64 * 1024, 'Response exceeds the validator limit');
    chunks.push(bytes);
  }
  const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  for (const key of ['foundation_hash', 'tokenizer_hash', 'adapter_hash']) {
    assert.equal(result[key], request[key], `Score identity mismatch for ${key}`);
  }
  if (Object.hasOwn(result, 'input_root')) assert.equal(result.input_root, request.input_root);
  assert.equal(result.results.length, request.batch.length, 'Expected one result for each input');
  const scores = result.results.map(({error, score}, index) => {
    assert(error === undefined, `Executor rejected input ${index}`);
    assert(Number.isInteger(score) && score >= 0 && score <= 0xFFFFFFFF &&
      (score & 0x7F800000) !== 0x7F800000, `Invalid f32 bit pattern at input ${index}`);
    return score;
  });
  return {scores, seconds: (performance.now() - start) / 1_000};
}

export async function verifyJudgmentHost(packageBytes, packageUrl, scoringUrl, referenceUrl, fetchResponse = fetch) {
  const download = remoteUrl(packageUrl);
  const runnable = remoteUrl(scoringUrl);
  assert.notEqual(download.href, runnable.href, 'Supply separate download and scoring URLs');
  const reference = new URL(referenceUrl);
  assert(reference.protocol === 'http:' && reference.hostname === '127.0.0.1' &&
    !reference.username && !reference.password, 'Supply a trusted local adapterexec URL on 127.0.0.1');
  const {header, maxTokens} = readJudgmentHeader(packageBytes);
  const batch = makeBatch(maxTokens);
  const leaves = batch.map(({tokens}, index) => `${index}:${sha256(JSON.stringify({
    input_ids: tokens, attention_mask: tokens.map(() => 1),
  }))}`);
  const request = {
    batch, foundation_hash: header.foundation_hash, tokenizer_hash: header.tokenizer_hash,
    adapter_hash: keccak256(packageBytes).slice(2), input_root: sha256(leaves.sort().join('\n')),
  };
  await verifyDownload(download, packageBytes, fetchResponse);
  const local = await readBatchScores(reference, request, fetchResponse);
  const served = await readBatchScores(runnable, request, fetchResponse);
  assert.deepEqual(served.scores, local.scores, 'Public score bits differ from the reference executor');
  return {
    verified_at: new Date().toISOString(), family: header.intent, class: header.class,
    package_url: download.href, runnable_url: runnable.href, package_sha256: sha256(packageBytes),
    adapter_keccak256: request.adapter_hash, foundation_sha256: request.foundation_hash,
    tokenizer_sha256: request.tokenizer_hash, batch_input_root: request.input_root, batch_items: batch.length,
    reference_seconds: local.seconds, public_seconds: served.seconds,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    assert.equal(args.length, 4,
      'Usage: node tools/verify-judgment-host.mjs PACKAGE PACKAGE_HTTPS_URL RUNNABLE_HTTPS_URL LOCAL_REFERENCE_URL');
    const [packagePath, packageUrl, scoringUrl, referenceUrl] = args;
    const report = await verifyJudgmentHost(await readFile(packagePath), packageUrl, scoringUrl, referenceUrl);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
