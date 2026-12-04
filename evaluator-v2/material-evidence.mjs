import {isDeepStrictEqual} from 'node:util';
import {decimal, formatRatio} from '../src/decimal.mjs';
import {exactNumberToken} from './exact-number-token.mjs';
import {parseUniqueJson} from './strict-json.mjs';

const HOUR = 3600000;
const NWS = 'https://api.weather.gov';
const NOAA = 'https://www.ncei.noaa.gov/access/services/data/v1';
const USGS = 'https://waterservices.usgs.gov/nwis/iv/';
const RPC_SOURCES = new Set(['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org']);
const address = /^0x[a-f0-9]{40}$/i;
const hash = /^0x[a-f0-9]{64}$/i;
const quantity = /^0x(?:0|[1-9a-f][a-f0-9]{0,63})$/i;

function need(condition, code) {
  if (!condition) throw new Error(code);
}

function day(value) {
  need(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value, 'INVALID_DAY');
  return value;
}

function clock(value) {
  need(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value), 'INVALID_TIMESTAMP');
  day(value.slice(0, 10));
  need(Number(value.slice(11, 13)) < 24 && Number.isFinite(Date.parse(value)), 'INVALID_TIMESTAMP');
  return Date.parse(value);
}

// Compute the canonical comparison fields from the captured NWS window.
function forecast(request, evidence) {
  const coords = typeof request.location === 'string' && request.location.split(',').map(Number);
  const hours = request.window_hours ?? 24;
  need(/^[-\d.]+,[-\d.]+$/.test(request.location) && coords.length === 2 &&
    Math.abs(coords[0]) <= 90 && Math.abs(coords[1]) <= 180 &&
    Number.isInteger(hours) && hours >= 1 && hours <= 48, 'UNSUPPORTED_FORECAST_REQUEST');
  const [lat, lon] = coords;
  const now = clock(evidence.captured_at);
  need(evidence.point_url === NWS + '/points/' + lat + ',' + lon &&
    isDeepStrictEqual(evidence.coordinates, [lon, lat]) &&
    typeof evidence.forecast_url === 'string' &&
    /^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast\/hourly$/.test(evidence.forecast_url) &&
    evidence.forecast_url === evidence.point_hourly_url, 'FORECAST_GRID_MISMATCH');
  const issue = clock(evidence.issued_at);
  need(issue <= now && now - issue <= 12 * HOUR, 'STALE_OR_FUTURE_FORECAST');
  const start = Math.ceil(now / HOUR) * HOUR;
  need(Array.isArray(evidence.periods) && evidence.periods.length <= 192, 'INVALID_FORECAST_PERIODS');
  const selected = evidence.periods.filter(row => {
    const from = clock(row.startTime);
    return from >= start && from < start + hours * HOUR;
  }).sort((a, b) => clock(a.startTime) - clock(b.startTime));
  need(selected.length === hours, 'INCOMPLETE_FORECAST_WINDOW');
  const temperatures = [];
  const probabilities = [];
  for (const [index, row] of selected.entries()) {
    const from = start + index * HOUR;
    need(clock(row.startTime) === from && clock(row.endTime) === from + HOUR, 'GAP_OR_OVERLAP');
    need(Number.isInteger(row.temperature) && ['C', 'F'].includes(row.temperatureUnit), 'INVALID_TEMPERATURE_UNIT');
    // NWS integer inputs. Convert and round half-up to three Celsius decimal places.
    const celsius = row.temperatureUnit === 'C' ? row.temperature : Number(formatRatio(BigInt(row.temperature - 32) * 5n, 9n, 3));
    const pop = row.probabilityOfPrecipitation;
    need(celsius >= -90 && celsius <= 60 && pop?.unitCode === 'wmoUnit:percent' &&
      Number.isInteger(pop.value) && pop.value >= 0 && pop.value <= 100, 'INVALID_FORECAST_MEASURE');
    temperatures.push(celsius);
    probabilities.push(pop.value);
  }
  const condition = selected[0].shortForecast;
  need(typeof condition === 'string' && condition.trim().length > 0 && condition.length <= 100, 'NO_FORECAST_CONDITION');
  return {
    location: request.location,
    when: new Date(start).toISOString() + '/' + new Date(start + hours * HOUR).toISOString(),
    temp_max_c: Math.max(...temperatures), temp_min_c: Math.min(...temperatures),
    precipitation_probability_pct: Math.max(...probabilities), condition
  };
}

function sourceQuery(raw, base, expected) {
  const url = new URL(raw);
  const named = new URL(base);
  need(url.origin === named.origin && url.pathname === named.pathname && !url.username && !url.password &&
    !url.hash && [...url.searchParams].length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, value]) => url.searchParams.getAll(key).length === 1 &&
      url.searchParams.get(key) === value), 'SOURCE_QUERY_MISMATCH');
}

function dailyWeather(request, evidence) {
  need(request.location === 'Central Park, New York, NY', 'UNSUPPORTED_STATION_LOCATION');
  const date = day(request.date);
  need(date < new Date(clock(evidence.captured_at)).toISOString().slice(0, 10), 'NON_HISTORICAL_DAY');
  sourceQuery(evidence.source_url, NOAA, {
    dataset: 'daily-summaries', stations: 'USW00094728', startDate: date, endDate: date,
    dataTypes: 'TMAX,TMIN,PRCP', units: 'metric', format: 'json', includeAttributes: 'true'
  });
  need(Array.isArray(evidence.rows) && evidence.rows.length === 1, 'MISSING_OR_DUPLICATE_DAILY_RECORD');
  const [row] = evidence.rows;
  need(row.DATE === date && row.STATION === 'USW00094728', 'DAILY_STATION_OR_DATE_MISMATCH');
  for (const field of ['TMAX', 'TMIN', 'PRCP']) {
    const flags = row[field + '_ATTRIBUTES']?.split(',');
    need(typeof row[field] === 'string' && /^-?\d+(?:\.\d{1,3})?$/.test(row[field]) &&
      flags?.length >= 3 && flags[0] === '' && flags[1] === '', 'UNSUPPORTED_OR_FLAGGED_DAILY_VALUE');
  }
  const high = Number(row.TMAX), low = Number(row.TMIN), precipitation = Number(row.PRCP);
  need(low >= -90 && low <= high && high <= 60 && precipitation >= 0 && precipitation <= 2000, 'DAILY_RANGE');
  return {location: request.location, date, temp_max_c: row.TMAX, temp_min_c: row.TMIN, precipitation_mm: row.PRCP,
    condition: precipitation > 0 ? 'Precipitation recorded' : 'No measurable precipitation'};
}

function streamflow(request, evidence) {
  const site = /^USGS:(\d{8})$/.exec(request.sensor ?? '')?.[1];
  need(site && request.metric === 'discharge', 'UNSUPPORTED_SENSOR_REQUEST');
  sourceQuery(evidence.source_url, USGS, {format: 'json', sites: site, parameterCd: '00060', siteStatus: 'active'});
  const now = clock(evidence.captured_at);
  need(evidence.site === site && evidence.parameter_code === '00060' && evidence.unit === 'ft3/s' &&
    Array.isArray(evidence.readings) && evidence.readings.length >= 1 && evidence.readings.length <= 24, 'SENSOR_REFERENCE_MISMATCH');
  const readings = evidence.readings.map(row => ({...row, time: clock(row.dateTime)})).sort((a, b) => b.time - a.time);
  const [latest, previous] = readings;
  need(latest.time <= now && now - latest.time <= 3 * HOUR && latest.time !== previous?.time, 'STALE_OR_AMBIGUOUS_SENSOR_RECORD');
  need(Array.isArray(latest.qualifiers) && latest.qualifiers.length === 1 && ['A', 'P'].includes(latest.qualifiers[0]) &&
    typeof latest.value === 'string' && /^\d+(?:\.\d{1,6})?$/.test(latest.value) &&
    Number(latest.value) <= 1e12, 'UNUSABLE_SENSOR_RECORD');
  return {sensor: request.sensor, metric: request.metric, value: latest.value, unit: 'ft3/s',
    observed_at: new Date(latest.time).toISOString()};
}

function invoice(request, evidence) {
  need(typeof request.invoice === 'string' && request.invoice.length > 0 && request.invoice.length <= 80 &&
    typeof request.ledger === 'string' && request.ledger.length > 0 && request.ledger.length <= 80, 'UNSUPPORTED_INVOICE_REQUEST');
  const invoices = evidence.invoices.filter(row => row.invoice === request.invoice);
  const postings = evidence.postings.filter(row => row.invoice === request.invoice && row.ledger === request.ledger);
  need(invoices.length === 1 && postings.length === 1, 'MISSING_OR_DUPLICATE_RECORD');
  const [record] = invoices, [entry] = postings;
  need(record.currency === 'USD' && entry.currency === 'USD', 'CURRENCY_MISMATCH');
  need([record.total, entry.total].every(total => typeof total === 'string' && /^\d{1,12}\.\d\d$/.test(total)), 'INVALID_MONEY');
  const cents = BigInt(record.total.replace('.', '')) - BigInt(entry.total.replace('.', ''));
  const reconciliation = cents === 0n;
  const explanation = reconciliation ? 'Invoice and ledger totals match.' :
    cents > 0n ? 'Invoice total exceeds ledger total.' : 'Ledger total exceeds invoice total.';
  return {reconciled: reconciliation, discrepancy: formatRatio(cents, 100n, 2), explanation};
}

function rpcPair(evidence, blockNumber, target, methods) {
  const now = clock(evidence.captured_at);
  need(Array.isArray(evidence.captures) && evidence.captures.length === 2 &&
    new Set(evidence.captures.map(row => row.source)).size === 2, 'TWO_RPC_CAPTURES_REQUIRED');
  const rows = evidence.captures.map(row => {
    const {source, chain, header, query, result} = row;
    need(RPC_SOURCES.has(source) && chain === '0x1' && typeof header.hash === 'string' &&
      hash.test(header.hash) && quantity.test(header.number) && quantity.test(header.timestamp), 'INVALID_ETHEREUM_HEADER');
    need(BigInt(header.number) === BigInt(blockNumber) && BigInt(header.timestamp) * 1000n <= BigInt(now), 'WRONG_REFERENCE_BLOCK');
    need(query.target === target && query.blockHash === header.hash && query.requireCanonical === true &&
      isDeepStrictEqual(query.methods, methods), 'UNBOUND_ETHEREUM_QUERY');
    return {header, result};
  });
  need(isDeepStrictEqual(rows[0], rows[1]), 'ETHEREUM_REFERENCE_DISAGREEMENT');
  return rows[0];
}

function accountBalance(request, evidence) {
  need(typeof request.address === 'string' && address.test(request.address) &&
    Number.isSafeInteger(request.block) && request.block >= 0 && request.block <= 1e12 &&
    (request.chain ?? 'ethereum') === 'ethereum' && (request.metric ?? 'balance') === 'balance', 'UNSUPPORTED_BALANCE_REQUEST');
  const target = request.address.toLowerCase();
  const {result} = rpcPair(evidence, request.block, target, ['eth_getBalance', 'eth_getTransactionCount']);
  need(typeof result.balance_wei === 'string' && typeof result.nonce === 'string' &&
    quantity.test(result.balance_wei) && quantity.test(result.nonce), 'MALFORMED_ACCOUNT_STATE');
  const wei = BigInt(result.balance_wei), nonce = BigInt(result.nonce);
  need(wei <= 10n ** 29n && nonce <= 10n ** 12n, 'ACCOUNT_VALUE_RANGE');
  return {balance_gwei: formatRatio(wei, 10n ** 9n, 6), address: target, block: String(request.block),
    chain: 'ethereum', tx_count: nonce.toString()};
}

function totalSupply(request, evidence) {
  const target = /^ethereum:(0x[a-fA-F0-9]{40})$/.exec(request.token ?? '')?.[1].toLowerCase();
  need(target && Number.isSafeInteger(evidence.block) && evidence.block >= 0, 'UNSUPPORTED_TOKEN_REQUEST');
  const {result, header} = rpcPair(evidence, evidence.block, target, ['eth_call:0x18160ddd', 'eth_call:0x313ce567']);
  need(clock(evidence.captured_at) - Number(BigInt(header.timestamp)) * 1000 <= HOUR, 'STALE_SUPPLY_BLOCK');
  need(typeof result.raw_supply === 'string' && typeof result.decimals === 'string' &&
    hash.test(result.raw_supply) && hash.test(result.decimals), 'MALFORMED_ERC20_RESULT');
  const raw = BigInt(result.raw_supply), precision = BigInt(result.decimals);
  need(precision <= 24n && raw <= 10n ** (15n + precision), 'SUPPLY_VALUE_RANGE');
  return {total_supply: formatRatio(raw, 10n ** precision, Number(precision))};
}

const policies = {
  WEATHER_FORECAST_GENERAL: {reference: forecast, numbers: ['temp_max_c', 'temp_min_c', 'precipitation_probability_pct']},
  WEATHER_FORECAST_VERIFY_GENERAL: {reference: dailyWeather, numbers: ['temp_max_c', 'temp_min_c', 'precipitation_mm']},
  SENSOR_TELEMETRY_VERIFY_GENERAL: {reference: streamflow, numbers: ['value']},
  INVOICE_LEDGER_RECONCILE_GENERAL: {reference: invoice, numbers: ['discrepancy']},
  ONCHAIN_METRIC_VERIFY_GENERAL: {reference: accountBalance, numbers: ['balance_gwei', 'tx_count']},
  TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL: {reference: totalSupply, numbers: ['total_supply']}
};

export const MATERIAL_INTENTS = Object.freeze(Object.keys(policies));

export function checkMaterialEvidence(intent, request, evidence, candidate) {
  let expected;
  const policy = policies[intent];
  try {
    need(Object.hasOwn(policies, intent), 'UNSUPPORTED_INTENT');
    expected = policy.reference(request, evidence);
  } catch (error) {
    return {outcome: 'abstain', refusal: error.message, source_authenticity_verified: false};
  }

  try {
    need(typeof candidate === 'string' && Buffer.byteLength(candidate) <= 32768, 'BAD_CANDIDATE');
    const answer = parseUniqueJson(candidate);
    const fields = Object.keys(expected);
    need(answer && typeof answer === 'object' && !Array.isArray(answer) && Object.keys(answer).length === fields.length &&
      fields.every(field => Object.hasOwn(answer, field)), 'CANONICAL_FIELDS_REQUIRED');
    for (const field of fields) {
      if (policy.numbers.includes(field)) {
        const {ratio} = exactNumberToken(candidate, field, {signed: true});
        const truth = decimal(expected[field]);
        need(ratio.n * truth.d === truth.n * ratio.d, field.toUpperCase() + '_MISMATCH');
      } else if (field === 'observed_at') {
        need(clock(answer[field]) === clock(expected[field]), 'OBSERVED_AT_MISMATCH');
      } else {
        need(answer[field] === expected[field], field.toUpperCase() + '_MISMATCH');
      }
    }
  } catch (error) {
    return {outcome: 'reject', reason: error.message, source_authenticity_verified: false};
  }
  return {outcome: 'accept', source_authenticity_verified: false};
}
