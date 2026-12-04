import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { boundedText } from '../src/onchain/rpc.mjs';
import { MISSION_ENDPOINTS } from '../src/mission-expansion.mjs';
import { DEMAND_ENDPOINTS } from '../src/demand-expansion.mjs';
import { bytesHash } from './lib/v2-validation.mjs';
import { placesDescriptor } from './render-places-miner.mjs';
import { createV2Worker } from '../deploy/v2-worker.mjs';
import { createDemandExpansion } from '../src/demand-expansion.mjs';
import { HOSTED_MODEL } from '../src/top-demand-generation.mjs';
import { TOP_DEMAND_INTENTS, topDemandDescriptor } from './render-top-demand-miner.mjs';

const root = resolve(import.meta.dirname, '..');
const allEndpoints = [...MISSION_ENDPOINTS, ...DEMAND_ENDPOINTS];
const args = process.argv.slice(2);
const demandOnly = args.length === 1 && args[0] === '--demand';
const topOnly = args.length === 1 && args[0] === '--top';
const topSources = args.length === 1 && args[0] === '--top-sources';
const topModel = args.length === 1 && args[0] === '--top-model';
const topPreview = args.length === 1 && args[0] === '--top-preview';
const topHosted = args.length === 2 && args[0] === '--top-hosted';
const topCandidate = topOnly || topSources || topModel || topPreview || topHosted;
assert(args.length === 0 || demandOnly || topCandidate || (args[0] === '--weather' && args.length === 3) ||
  (args[0] === '--gas' && args.length === 2), 'Use --top, --top-sources, --top-model, --top-preview, --top-hosted https://WORKER.workers.dev, --demand, --weather "Miami, FL" YYYY-MM-DD or --gas base');
const hostedOrigin = topHosted ? new URL(args[1]).origin : 'http://127.0.0.1:18088';
if (topHosted) assert(/^https:\/\/referenceforge-ready\.[a-z0-9-]+\.workers\.dev$/.test(args[1]), 'Use the verified ReferenceForge hosted origin');
const screenshotIntents = new Set(TOP_DEMAND_INTENTS);
const endpoints = topCandidate ? allEndpoints.filter(endpoint => screenshotIntents.has(endpoint.intent)) : allEndpoints;
if (topCandidate) assert.equal(endpoints.length, screenshotIntents.size);
const origin = 'https://devnode.telegraphprotocol.com/engine/v1/intents/';
const descriptor = topCandidate ? topDemandDescriptor(topHosted ? { baseUrl: hostedOrigin } : undefined) : placesDescriptor();
if (!topCandidate) descriptor.description += ' Local mission and demand expansion candidate with documented source and input subsets.';
const contracts = await Promise.all(endpoints.map(async endpoint => {
  const signal = AbortSignal.timeout(10_000);
  const response = await fetch(origin + endpoint.intent, { signal, redirect: 'error' });
  assert.equal(response.status, 200);
  const detail = JSON.parse(await boundedText(response, 512_000, signal));
  assert.equal(detail.intent_name, endpoint.intent);
  assert.deepEqual([detail.request.schema_version, detail.response.format_version], endpoint.versions);
  assert.equal(detail.onchain.ready, true);
  assert.deepEqual(detail.request.params.map(field => field.name).sort(), endpoint.params.map(param => param.name).sort());
  for (const field of detail.request.params) {
    const param = endpoint.params.find(param => param.name === field.name);
    assert.equal(field.required, true);
    assert.equal(['date', 'enum'].includes(field.type) ? 'string' : field.type, param.type);
  }
  const omitted = detail.response.fields.filter(field => !Object.hasOwn(endpoint.output, field.name));
  assert.deepEqual(omitted.map(field => field.name), endpoint.omitted ?? []);
  assert(omitted.every(field => field.off_chain && !field.scored));
  for (const [name, unit] of Object.entries(endpoint.output)) {
    const field = detail.response.fields.find(field => field.name === name);
    assert(field);
    assert.equal(field.unit ?? null, unit);
  }
  return { intent: endpoint.intent, request: detail.request, response: detail.response, omitted_fields: omitted.map(field => field.name) };
}));

for (const endpoint of topCandidate ? [] : endpoints) {
  const { path, intent } = endpoint;
  descriptor.semantics.supported_intents.push(intent);
  descriptor.endpoints.push({
    path, external_path: path, method: 'GET', description: endpoint.description, intents: [intent],
    params: { query: { required: endpoint.params.map(param => ({ ...param, intents: ['*'] })), optional: [] } }
  });
  descriptor.intent_mapping[intent] = {
    endpoint: path,
    input: Object.fromEntries(endpoint.params.map(({ name }) => [name, { from: name }])),
    output: Object.fromEntries(Object.entries(endpoint.output).map(([name, unit]) => [name, { path: name, ...(unit ? { unit } : {}) }]))
  };
}

// Exercise the Worker entry point in the configured runtime, with the same
// places resolver as the deployed five-Intent Worker.
const config = JSON.parse(await readFile(resolve(root, 'deploy/places.wrangler.jsonc'), 'utf8'));
const output = await build({
  entryPoints: [resolve(root, 'deploy/mission-expansion-worker.mjs')],
  bundle: true, write: false, format: 'esm', platform: 'browser', external: ['node:*', 'cloudflare:workers']
});
const moduleName = 'mission-expansion-local.mjs';
const worker = new Miniflare({ workers: [{ config: {
  name: 'mission-expansion-local', compatibilityDate: config.compatibility_date,
  manifest: { mainModule: moduleName, modules: { [moduleName]: { type: 'esm', contents: output.outputFiles[0].text } } }
} }] });

const cases = [
  ['/health', {}, 200],
  ['/v2/weather/history', { location: 'Miami, FL', date: '2024-06-12' }, 200, { temp_max_c: 28.9, temp_min_c: 23.3, precipitation_mm: 158.8 }],
  ['/v2/weather/history', { location: 'Austin, TX', date: '2024-08-21' }, 200, { temp_max_c: 42.8, temp_min_c: 26.1, precipitation_mm: 0 }],
  ['/v2/weather/history', { location: 'Boston, MA', date: '2024-02-13' }, 200, { temp_max_c: 3.3, temp_min_c: 0, precipitation_mm: 6.1 }],
  ['/v2/weather/history', { location: 'Miami', date: '2024-06-12' }, 422, { code: 'UNSUPPORTED_LOCATION' }],
  ['/v2/gas-price', { chain: 'base' }, 200],
  ['/v2/gas-price', { chain: 'base-sepolia' }, 200],
  ['/v2/gas-price', { chain: 'ethereum' }, 422, { code: 'UNSUPPORTED_CHAIN' }],
  ['/v2/academic-search', { query: 'CRISPR gene editing' }, 200],
  ['/v2/web-search', { query: 'Marie Curie' }, 200],
  ['/v2/news-search', { query: 'JavaScript' }, 200],
  ['/v2/news-headlines', { topic: 'NASA' }, 200],
  ['/v2/corporate-registry', { company: '923609016', jurisdiction: 'Norway' }, 200, {
    legal_name: 'EQUINOR ASA', registration_id: '923609016', active: true
  }],
  ['/v2/regulatory-filings', { entity: 'CIK 320193 10-K', period: '2025-01-01/2025-12-31' }, 200, { filing_count: 1 }],
  ['/v2/dns-record', { name: 'example.com', record_type: 'A' }, 200, { has_record: true }],
  ['/v2/dns-record', { name: 'example.invalid', record_type: 'A' }, 200, { has_record: false }],
  ['/v2/cve', { cve_id: 'CVE-2024-3094' }, 200, { cvss_score: 10, severity: 'CRITICAL' }],
  ['/v2/protocol-tvl', { protocol: 'aave-v3' }, 200],
  ['/v2/supply-yield', { project: 'aave-v3', symbol: 'USDC', chain: 'Ethereum' }, 200]
];
const modelAlias = process.env.REFERENCEFORGE_TEST_MODEL ?? 'referenceforge-smollm2-135m';
assert(/^referenceforge-[a-z0-9][a-z0-9.-]{0,70}$/.test(modelAlias), 'Invalid ReferenceForge local model alias');
const modelOrigin = 'http://127.0.0.1:18087';
let modelWorker, modelEnv;
if (topOnly || topModel) {
  const response = await fetch(modelOrigin + '/v1/models', { signal: AbortSignal.timeout(5000) });
  assert(response.ok && (await response.json()).data.some(model => model.id === modelAlias), 'Start the pinned local model before using --top');
  modelWorker = createV2Worker({ missionExpansion: createDemandExpansion() });
  modelEnv = { AI: { async run(model, { messages, max_completion_tokens, temperature, response_format }) {
    assert.equal(model, HOSTED_MODEL);
    const signal = AbortSignal.timeout(60_000);
    const response = await fetch(modelOrigin + '/v1/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal,
      body: JSON.stringify({ model: modelAlias, messages, max_tokens: max_completion_tokens, temperature, stream: false, seed: 7,
        ...(response_format ? { response_format } : {}) })
    });
    assert(response.ok);
    return JSON.parse(await boundedText(response, 32_768, signal));
  } } };
}
const screenshotPaths = new Set([
  '/v2/academic-search', '/v2/web-search', '/v2/news-search', '/v2/corporate-registry', '/v2/gas-price'
]);
const topCases = [
  ...cases.filter(([path]) => path === '/health' || screenshotPaths.has(path)),
  ['/v2/sanctions-screen', { name: 'LAZARUS GROUP' }, 200, { matched: true }],
  ['/v2/sanctions-screen', { name: 'TORNADO CASH' }, 200, { matched: false }],
  ['/v2/sanctions-screen', { name: 'Lazaruz Group' }, 422, { code: 'SANCTIONS_NAME_REVIEW' }],
  ['/v2/chat-completion', { message: 'What is the capital of Japan? Answer in one sentence.' }, 200, { reply: /\bTokyo\b/i }],
  ['/v2/chat-completion', { message: 'Will water freeze at room temperature under normal conditions?' }, 200, { verdict: 'Unlikely' }],
  ['/v2/research-query', { question: 'What does the research say about CRISPR?' }, 200, { answer: /CRISPR/i }],
  ['/v2/fact-check', { claim: 'CVE-2024-3094 has a CVSS v3.1 score of 10' }, 200, { verdict: 'True' }],
  ['/v2/fact-check', { claim: 'CVE-2024-3094 has a CVSS v3.1 score of 2' }, 200, { verdict: 'False' }],
  ['/v2/fact-check', { claim: 'SEC CIK 320193 filed Form 10-K between 2025-01-01 and 2025-12-31' }, 200, { verdict: 'True' }],
  ['/v2/fact-check', { claim: 'It will rain next week.' }, 200, { verdict: 'Unverified' }],
  ['/v2/text-generation', { prompt: 'Write exactly one sentence inviting students to a robotics workshop.' }, 200, { text: /robotics workshop/i }]
];
if (args[0] === '--weather') cases.push(['/v2/weather/history', { location: args[1], date: args[2] }, 200]);
if (args[0] === '--gas') cases.push(['/v2/gas-price', { chain: args[1] }, 200]);
const checks = [];
const contractByIntent = new Map(contracts.map(contract => [contract.intent, contract]));
const generationPaths = new Set(['/v2/chat-completion', '/v2/text-generation']);
const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
const casesToRun = topOnly || topPreview || topHosted ? topCases :
  topSources ? topCases.filter(([path]) => !generationPaths.has(path)) :
  topModel ? topCases.filter(([path]) => generationPaths.has(path)) : demandOnly
  ? cases.filter(([path]) => path === '/health' || DEMAND_ENDPOINTS.some(endpoint => endpoint.path === path))
  : cases;
try {
  for (const [path, params, expectedStatus, expectedFields = {}] of casesToRun) {
    const url = new URL(path, 'http://local.test');
    url.search = new URLSearchParams(params);
    const start = performance.now();
    let response, body;
    try {
      response = topPreview || topHosted
        ? await fetch(hostedOrigin + url.pathname + url.search, { signal: AbortSignal.timeout(40_000) })
        : modelWorker && generationPaths.has(path)
        ? await modelWorker.fetch(new Request(url.href), modelEnv)
        : await worker.dispatchFetch(url.href);
      body = await response.json();
    } catch (error) {
      checks.push({ path, params, status: response?.status ?? null,
        elapsed_ms: Math.round(performance.now() - start), errors: [error.name], body: {} });
      continue;
    }
    const endpoint = endpoints.find(endpoint => endpoint.path === path);
    const errors = [];
    if (response.status !== expectedStatus) errors.push('Unexpected HTTP status');
    const fields = body.error ?? body;
    for (const [field, value] of Object.entries(expectedFields)) {
      if (value instanceof RegExp ? typeof fields[field] !== 'string' || !value.test(fields[field]) : fields[field] !== value) {
        errors.push('Unexpected ' + field);
      }
    }
    if (path === '/v2/text-generation' && typeof fields.text === 'string' &&
        [...sentenceSegmenter.segment(fields.text)].length !== 1) errors.push('Generated text exceeds one sentence');
    if (expectedStatus === 200 && endpoint && response.ok) {
      if (body.intent !== endpoint.intent ||
          body.request_schema_version !== endpoint.versions[0] ||
          body.response_format_version !== endpoint.versions[1] ||
          !Object.keys(endpoint.output).every(field => Object.hasOwn(body, field) || endpoint.conditional?.includes(field)) ||
          Object.hasOwn(body, 'field_status')) errors.push('Unexpected Provider response shape');
      for (const field of contractByIntent.get(endpoint.intent).response.fields) {
        if (!Object.hasOwn(endpoint.output, field.name)) continue;
        const value = body[field.name];
        if (value === undefined && endpoint.conditional?.includes(field.name)) continue;
        const valid = field.type === 'number' || field.type === 'integer'
          ? Number.isFinite(value) && (field.type !== 'integer' || Number.isSafeInteger(value)) &&
            (!field.range || (value >= field.range[0] && value <= field.range[1]))
          : field.type === 'list' ? Array.isArray(value) && value.every(item => typeof item === 'string')
          : field.type === 'bool' ? typeof value === 'boolean'
          : field.type === 'enum' ? field.allowed.includes(value)
          : typeof value === 'string' && value.length > 0;
        if (!valid) errors.push('Invalid canonical value for ' + field.name);
      }
      if (typeof body.brief === 'string' && body.brief.length > 80) errors.push('Brief exceeds 80 characters');
      if (endpoint.intent === 'GAS_PRICE_GENERAL' &&
          (body.chain !== params.chain || !Number.isFinite(body.gas_price_gwei) ||
           BigInt(body.evidence.price_wei) * 21_000n !== BigInt(body.evidence.execution_fee_wei_21000))) errors.push('Gas calculation mismatch');
    }
    if (path === '/health' && (body.supported_intents?.length !== 15 ||
        body.local_candidate_intents?.join(',') !== allEndpoints.map(endpoint => endpoint.intent).join(','))) errors.push('Unexpected candidate activation');
    const elapsedMs = Math.round(performance.now() - start);
    if ((topPreview || topHosted) && path === '/v2/sanctions-screen' && response.ok && elapsedMs >= 500) {
      errors.push('Sanctions lookup exceeds the 500 ms mission target');
    }
    checks.push({ path, params, status: response.status, elapsed_ms: elapsedMs, errors, body });
  }
} finally {
  await worker.dispose();
}

const directory = resolve(root, 'reports', 'mission-expansion', new Date().toISOString().replaceAll(':', '-'));
await mkdir(directory, { recursive: true });
const bytes = JSON.stringify(descriptor, null, 2) + '\n';
let hostedSanctionsStatus = null;
if (topHosted) {
  const response = await fetch(hostedOrigin + '/referenceforge-top-demand-v2.yaml', {
    redirect: 'error', signal: AbortSignal.timeout(10_000)
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), bytes, 'Hosted descriptor bytes differ from the tested descriptor');
  const status = await fetch(hostedOrigin + '/sanctions-status', { signal: AbortSignal.timeout(10_000) });
  assert.equal(status.status, 200);
  hostedSanctionsStatus = await status.json();
}
const snapshotBytes = await readFile(resolve(root, 'dist/ofac/sanctions-snapshot.json'), 'utf8');
const snapshot = JSON.parse(snapshotBytes);
const report = {
  pass: checks.every(check => check.errors.length === 0), checked_at: new Date().toISOString(),
  scope: topHosted ? 'ten_screenshot_intents_hosted_worker' : topPreview ? 'ten_screenshot_intents_cloudflare_preview' : topOnly ? 'ten_screenshot_intents' : topSources ? 'eight_screenshot_source_intents' : topModel ? 'two_screenshot_model_intents' :
    demandOnly ? 'ten_demand_intents' : 'earlier_twelve_candidate_intents',
  inference_test_model: topPreview || topHosted ? HOSTED_MODEL : topOnly || topModel ? modelAlias : null,
  deployed: topHosted, hosted_origin: topHosted ? hostedOrigin : null,
  hosted_build: topHosted ? checks.find(check => check.path === '/health')?.body.version ?? null : null,
  hosted_rpc_configuration: topHosted ? checks.find(check => check.path === '/health')?.body.rpc_configuration ?? null : null,
  platform_validated: false, engine_delivery_verified: false,
  hosted_sanctions_status: hostedSanctionsStatus,
  local_snapshot_artifact: {
    sha256: bytesHash(snapshotBytes),
    checked_at: new Date(snapshot.checkedAt).toISOString(),
    expires_at: new Date(snapshot.expiresAt).toISOString(),
    names: Object.keys(snapshot.indexByName).length
  },
  descriptor_sha256: bytesHash(bytes), contracts, checks
};
const descriptorFile = topCandidate ? 'referenceforge-top-demand-v2.yaml' : 'referenceforge-mission-candidate.yaml';
await writeFile(resolve(directory, descriptorFile), bytes, { flag: 'wx' });
await writeFile(resolve(directory, 'acceptance.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({
  directory, pass: report.pass,
  checks: checks.map(({ path, params, status, elapsed_ms, body, errors }) => ({
    path, params, status, elapsed_ms, code: body.error?.code,
    precipitation_mm: body.precipitation_mm, gas_price_gwei: body.gas_price_gwei, errors
  }))
}, null, 2));
if (!report.pass) process.exitCode = 1;
