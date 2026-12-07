import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { checkCanonicalAnswer } from './lib/v2-validation.mjs';
import { COMPACT_PORTFOLIO_YAML_PATH, EXPANSION_ORIGIN, EXPANSION_YAML_PATH } from './render-intent-expansion.mjs';

const node = 'https://devnode.telegraphprotocol.com';
const owner = '0xfec66e0f5c64296ff190edced88c781eeedfd9d3';
const thresholdC = 8;

const { values } = parseArgs({ options: {
  'direct-only': { type: 'boolean' }, registration: { type: 'string' }, submission: { type: 'boolean' },
  location: { type: 'string' }, help: { type: 'boolean' }
} });
const directOnly = values['direct-only'] ?? false;
const registration = values.registration ?? null;
const worker = values.submission ? EXPANSION_ORIGIN : 'https://referenceforge.0xsaroj001.workers.dev';
const descriptorUrls = values.submission
  ? [COMPACT_PORTFOLIO_YAML_PATH, EXPANSION_YAML_PATH].map(path => worker + path)
  : [worker + '/referenceforge-places-v2.yaml'];
let descriptorUrl = descriptorUrls[0];
const location = values.location ?? '39.0997,-94.5786';
const usage = 'node tools/check-provider-weather-mission.mjs [--submission] [--location "Miami, FL"] (--direct-only | --registration <current-id>)';
if (values.help) {
  console.log(usage);
  process.exit(0);
}
assert(directOnly ? registration === null : /^[1-9]\d*$/.test(registration ?? ''), usage);

async function read(url, expectedStatus = 200) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, expectedStatus, `HTTP failure for ${url}`);
  return response;
}

let miner;
if (!directOnly) {
  ({ miner } = await (await read(`${node}/api/miners/${registration}`)).json());
  assert.equal(miner.activation_status, 'active');
  assert.equal(miner.miner_address.toLowerCase(), owner);
  assert.equal(miner.fee_address.toLowerCase(), owner);
  assert(descriptorUrls.includes(miner.yaml_url), 'Registration points outside the expected Provider descriptors');
  descriptorUrl = miner.yaml_url;
}

const descriptorBytes = Buffer.from(await (await read(descriptorUrl)).arrayBuffer());
const descriptorHash = createHash('sha256').update(descriptorBytes).digest('hex');
if (miner) assert.equal(descriptorHash, miner.yaml_hash.replace(/^0x/, ''));
const descriptor = JSON.parse(descriptorBytes);
assert.equal(descriptor.base_url, worker);
if (miner) assert.deepEqual([...miner.supported_intents].sort(), Object.keys(descriptor.intent_mapping).sort());

async function check(intent, params) {
  const mapping = descriptor.intent_mapping[intent];
  assert(mapping, `Descriptor has no mapping for ${intent}`);
  if (miner) assert(miner.supported_intents.includes(intent), `Registry has no supported Intent ${intent}`);
  const query = new URLSearchParams(Object.entries(mapping.input).map(([name, field]) => [field.from, params[name]]));
  const url = `${worker}${mapping.endpoint}?${query}`;
  const start = performance.now();
  const [response, contractResponse] = await Promise.all([
    read(url), read(`${node}/engine/v1/intents/${intent}`)
  ]);
  const elapsedMs = Math.round(performance.now() - start);
  const body = await response.json();
  const contract = await contractResponse.json();
  const conformance = {
    intent,
    served_versions: [body.request_schema_version, body.response_format_version],
    current_versions: [contract.request.schema_version, contract.response.format_version],
    passed: false
  };
  try {
    checkCanonicalAnswer(body, { ...contract, intent: contract.intent_name });
    conformance.passed = true;
  } catch (error) {
    if (miner || values.submission || error.code !== 'ERR_ASSERTION') throw error;
    conformance.error = error.message;
  }
  return { url, elapsed_ms: elapsedMs, body, conformance };
}

const [current, forecast] = await Promise.all([
  check('WEATHER_CHECK_TEMPERATURE', { location }),
  check('WEATHER_FORECAST_GENERAL', { location, window_hours: '6' })
]);
const observation = current.body.evidence;
const { hourly, window } = forecast.body.evidence;
assert.equal(observation.metrics.temperature, current.body.temperature_c);
assert(Number.isFinite(observation.age_seconds) && observation.age_seconds >= 0 && observation.age_seconds <= 5400);
assert(Number.isFinite(observation.station.distance_km) && observation.station.distance_km >= 0 && observation.station.distance_km <= 50);
const point = ({ latitude, longitude }) => [latitude, longitude];
assert.deepEqual(point(observation.location), point(forecast.body.evidence.location));
for (const outcome of [current, forecast]) {
  for (const source of outcome.body.evidence.sources) {
    assert.equal(new URL(source.source_url).origin, 'https://api.weather.gov');
    assert.match(source.payload_sha256, /^[a-f0-9]{64}$/);
  }
}
assert.equal(hourly.length, 6);
assert.equal(window.hours, hourly.length);
const start = Date.parse(window.start_time);
for (const [index, hour] of hourly.entries()) {
  assert.equal(Date.parse(hour.start_time), start + index * 3_600_000);
  assert.equal(Date.parse(hour.end_time), start + (index + 1) * 3_600_000);
  assert(Number.isFinite(hour.temperature_c) && Number.isFinite(hour.precipitation_probability_pct));
}
assert.equal(Date.parse(window.end_time), start + hourly.length * 3_600_000);
assert.equal(forecast.body.when, `${window.start_time}/${window.end_time}`);
assert.equal(Math.min(...hourly.map(hour => hour.temperature_c)), forecast.body.temp_min_c);
assert.equal(Math.max(...hourly.map(hour => hour.temperature_c)), forecast.body.temp_max_c);
assert.equal(Math.max(...hourly.map(hour => hour.precipitation_probability_pct)), forecast.body.precipitation_probability_pct);

const [unsupportedLocation, unsupportedWindow] = await Promise.all([
  read(`${worker}/v2/weather/current?location=0%2C0`, 422),
  read(`${worker}/v2/weather/forecast?location=${encodeURIComponent(location)}&window_hours=240`, 422)
]);
const locationError = (await unsupportedLocation.json()).error.code;
const windowError = (await unsupportedWindow.json()).error.code;
assert.equal(locationError, 'UNSUPPORTED_LOCATION');
assert.equal(windowError, 'UNSUPPORTED_WINDOW');

const report = {
  checked_at: new Date().toISOString(), registration, descriptor_sha256: descriptorHash, location,
  registry_descriptor_verified: Boolean(miner),
  workflow: 'Resources and Agriculture temperature alert example', threshold_c: thresholdC,
  current_c: current.body.temperature_c, six_hour_minimum_c: forecast.body.temp_min_c,
  decision: Math.min(current.body.temperature_c, forecast.body.temp_min_c) <= thresholdC ? 'alert' : 'no_alert',
  evidence_scope: 'Author-run direct Provider HTTP requests and live public Telegraph schemas',
  engine_delivery_verified: false, checks: [current, forecast],
  conformance: [current.conformance, forecast.conformance],
  rejection_checks: [locationError, windowError]
};
const directory = 'reports/provider-acceptance';
await mkdir(directory, { recursive: true });
const file = `${directory}/${report.checked_at.replaceAll(':', '-')}-weather-mission.json`;
await writeFile(file, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
const { checks, ...summary } = report;
console.log(JSON.stringify({ file, ...summary }, null, 2));
