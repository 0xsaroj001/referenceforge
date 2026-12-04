import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { ServiceError } from './errors.mjs';
import { NETWORKS, networkName } from './onchain/input.mjs';
import { abortable, boundedBytes, boundedText, createRpcSession, digest, withRpcReserve } from './onchain/rpc.mjs';
import { createDemandSources } from './demand-sources.mjs';
import { corroboratedUsdQuote } from './intent-market.mjs';
import { decimal, formatRatio } from './decimal.mjs';

const stations = new Map([
  ['miami, fl', { name: 'Miami, FL', archive: 'USW00012839', cf6: 'KMIA', timezone: 'America/New_York' }],
  ['austin, tx', { name: 'Austin, TX', archive: 'USW00013958', cf6: 'KATT', timezone: 'America/Chicago' }],
  ['boston, ma', { name: 'Boston, MA', archive: 'USW00014739', cf6: 'KBOS', timezone: 'America/New_York' }],
  ['new york, ny', { name: 'New York, NY', archive: 'USW00094728', cf6: 'KNYC', timezone: 'America/New_York' }],
  ['chicago, il', { name: 'Chicago, IL', archive: 'USW00094846', cf6: 'KORD', timezone: 'America/Chicago' }],
  ['los angeles, ca', { name: 'Los Angeles, CA', archive: 'USW00023174', cf6: 'KLAX', timezone: 'America/Los_Angeles' }],
  ['san francisco, ca', { name: 'San Francisco, CA', archive: 'USW00023234', cf6: 'KSFO', timezone: 'America/Los_Angeles' }],
  ['seattle, wa', { name: 'Seattle, WA', archive: 'USW00024233', cf6: 'KSEA', timezone: 'America/Los_Angeles' }],
  ['phoenix, az', { name: 'Phoenix, AZ', archive: 'USW00023183', cf6: 'KPHX', timezone: 'America/Phoenix' }]
]);
const archiveStateNames = {
  florida: 'fl', texas: 'tx', massachusetts: 'ma', 'new york': 'ny', illinois: 'il',
  california: 'ca', washington: 'wa', arizona: 'az'
};

function historicalStation(location) {
  if (typeof location !== 'string') return undefined;
  const place = location.trim().toLowerCase().replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ');
  const exact = stations.get(place === 'new york city, ny' ? 'new york, ny' : place);
  if (exact) return exact;
  const states = Object.entries(archiveStateNames);
  for (const [name, code] of states) {
    for (const suffix of [', ' + name, ' ' + name, ' ' + code]) {
      if (!place.endsWith(suffix)) continue;
      const city = place.slice(0, -suffix.length);
      const match = stations.get((city === 'new york city' ? 'new york' : city) + ', ' + code);
      if (match) return match;
    }
  }
  return undefined;
}

export const MISSION_ENDPOINTS = Object.freeze([
  {
    intent: 'WEATHER_FORECAST_VERIFY_GENERAL', path: '/v2/weather/history', versions: [3, 3],
    description: 'Station-specific past daily weather from NOAA Daily Summaries corroborated against the NWS CF6 report. Locations: Miami, FL (International Airport), Austin, TX (Camp Mabry), or Boston, MA (Logan Airport). Refuses dates without both reports.',
    params: [
      { name: 'location', type: 'string', description: 'Miami, FL; Austin, TX; or Boston, MA. Explicit state abbreviation required.' },
      { name: 'date', type: 'string', description: 'Past station-local calendar date in YYYY-MM-DD format.' }
    ],
    output: { location: null, date: null, temp_max_c: 'degrees Celsius', temp_min_c: 'degrees Celsius', precipitation_mm: 'mm', condition: null }
  },
  {
    intent: 'GAS_PRICE_GENERAL', path: '/v2/gas-price', versions: [3, 3],
    description: 'Current Base or Base Sepolia execution-gas price from two agreeing public RPC quotes with fresh heads. The 21,000-gas native execution cost in evidence excludes the L1 data fee and any other fees. No USD estimate.',
    params: [{ name: 'chain', type: 'string', description: 'base or base-sepolia, explicitly.' }],
    output: { chain: null, gas_price_gwei: 'gwei', as_of: null },
    omitted: ['transfer_fee_usd']
  }
]);

const fail = (code, message, status = 422) => { throw new ServiceError(code, message, status); };
const invalid = () => fail('INVALID_SOURCE_RESULT', 'The upstream data failed identity, format or range checks.', 502);
const weatherUnavailable = () => fail('WEATHER_ARCHIVE_UNAVAILABLE', 'A required weather archive failed, timed out or exceeded bounds.', 503);
const quantity = value => {
  if (typeof value !== 'string' || !/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/.test(value)) invalid();
  return BigInt(value);
};
const fahrenheitToCelsius = value => (value - 32) * 5 / 9;
const metric = (row, field, min, max) => {
  const value = row[field], flags = row[field + '_ATTRIBUTES'];
  const attributes = typeof flags === 'string' ? flags.split(',') : [];
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d)?$/.test(value) ||
      attributes.length < 3 || Number(value) < min || Number(value) > max) invalid();
  if (attributes[1] !== '') fail('WEATHER_QUALITY_FLAG', 'NOAA flagged a required observation.', 503);
  return Number(value);
};

const dailyFields = ['TMAX', 'TMIN', 'PRCP'];

function stationMetric(row, field, value, measurement, quality, source) {
  if (!/^-?\d+$/.test(value)) invalid();
  if (value === '-9999' || !source.trim() || (field === 'PRCP' && ['I', 'P'].includes(measurement))) return false;
  row[field] = String(Number(value) / 10);
  row[field + '_ATTRIBUTES'] = [measurement.trim(), quality.trim(), source].join(',');
  return true;
}

function dailyStationRow(raw, station, date) {
  // NOAA GHCN-Daily stores one fixed-width line per station, month and metric.
  const month = station + date.slice(0, 7).replace('-', '');
  const offset = 21 + (Number(date.slice(8)) - 1) * 8;
  const row = { STATION: station, DATE: date };
  for (const field of dailyFields) {
    const prefix = month + field;
    const start = raw.startsWith(prefix) ? 0 : raw.indexOf('\n' + prefix) + 1;
    if (!raw.startsWith(prefix, start)) return [];
    const end = raw.indexOf('\n', start);
    const line = raw.slice(start, end === -1 ? undefined : end).replace(/\r$/, '');
    if (line.length !== 269 || raw.includes('\n' + prefix, start + 1)) invalid();
    const value = line.slice(offset, offset + 5).trim();
    const [measurement, quality, source] = line.slice(offset + 5, offset + 8);
    if (!stationMetric(row, field, value, measurement, quality, source)) return [];
  }
  return [row];
}

function scanStationCsv(archive, station, date) {
  const prefix = `${station},${date.replaceAll('-', '')},`;
  const marker = '\n' + prefix;
  const row = { STATION: station, DATE: date }, seen = new Set();
  function inspect(start) {
    const newline = archive.indexOf(10, start);
    const end = newline < 0 ? archive.length : newline;
    if (end - start > 256) invalid();
    const columns = archive.toString('utf8', start, end).trimEnd().split(',');
    const [, , field, value, measurement, quality, source] = columns;
    if (!dailyFields.includes(field)) return;
    if (columns.length !== 8 || seen.has(field) || [measurement, quality, source].some(flag => flag.length > 1)) invalid();
    seen.add(field);
    stationMetric(row, field, value, measurement, quality, source);
  }
  if (archive.toString('utf8', 0, prefix.length) === prefix) inspect(0);
  for (let start = archive.indexOf(marker); start >= 0; start = archive.indexOf(marker, start + 1)) {
    inspect(start + 1);
  }
  return dailyFields.every(field => Object.hasOwn(row, field)) ? [row] : [];
}

export function createMissionExpansion({ fetchImpl = fetch, now = Date.now, onRpcError = () => {}, gasNetworks = NETWORKS } = {}) {
  const { read: readMarket } = createDemandSources(fetchImpl, now);
  async function readWeather(url, limit, signal, decode = JSON.parse) {
    let raw;
    try {
      signal.throwIfAborted();
      const response = await abortable(fetchImpl(url.href, { signal, redirect: 'manual', headers: { accept: 'application/json' } }), signal);
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new Error('upstream HTTP error');
      }
      raw = await boundedText(response, limit, signal);
    } catch {
      weatherUnavailable();
    }
    let data;
    try { data = decode(raw); }
    catch (error) { if (error instanceof ServiceError) throw error; invalid(); }
    return { data, source: { source_url: url.href, fetched_at: new Date(now()).toISOString(), payload_sha256: await digest(raw) } };
  }

  async function readCompressedStation(station, date, signal) {
    const url = `https://www.ncei.noaa.gov/pub/data/ghcn/daily/by_station/${station.archive}.csv.gz`;
    try {
      signal.throwIfAborted();
      const response = await abortable(fetchImpl(url, { signal, redirect: 'manual', headers: { accept: 'application/gzip' } }), signal);
      if (!response.ok || !response.body) {
        void response.body?.cancel().catch(() => {});
        weatherUnavailable();
      }
      const compressed = await boundedBytes(response, 4_000_000, signal);
      signal.throwIfAborted();
      // The synchronous zlib reader accepts the trailing zero padding in NOAA exports.
      const archive = gunzipSync(compressed, { maxOutputLength: 24_000_000 });
      const data = scanStationCsv(archive, station.archive, date);
      const payload_sha256 = createHash('sha256').update(compressed).digest('hex');
      return { data, source: { source_url: url, fetched_at: new Date(now()).toISOString(), payload_sha256 } };
    } catch (error) {
      if (error instanceof ServiceError) throw error;
      weatherUnavailable();
    }
  }

  async function readDailySummary(archive, station, date, signal, cf6Read) {
    let daily;
    try {
      daily = await readWeather(archive, 8192, AbortSignal.any([signal, AbortSignal.timeout(2500)]));
    } catch (error) {
      if (error.code !== 'WEATHER_ARCHIVE_UNAVAILABLE' || signal.aborted) throw error;
    }
    if (daily) {
      if (!Array.isArray(daily.data) || daily.data.length > 0) return daily;
      const { data } = await cf6Read;
      if (!Array.isArray(data?.results) || !data.results.some(row => row?.valid === date && row.station === station.cf6)) return daily;
    }
    try {
      return await readCompressedStation(station, date, AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    } catch (error) {
      if (error.code !== 'WEATHER_ARCHIVE_UNAVAILABLE' || signal.aborted) throw error;
    }
    const stationFile = new URL(`https://www.ncei.noaa.gov/pub/data/ghcn/daily/all/${station.archive}.dly`);
    return readWeather(stationFile, 8_000_000, signal, raw => dailyStationRow(raw, station.archive, date));
  }

  async function historicalWeather({ location, date }, { signal, startSource }) {
    const station = historicalStation(location);
    if (!station) fail('UNSUPPORTED_LOCATION', 'Use a supported city and state: ' + [...stations.values()].map(row => row.name).join('; ') + '.');
    const parsed = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date || date < '1900-01-01') {
      fail('INVALID_DATE', 'Use an exact YYYY-MM-DD date from 1900 onward.');
    }
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: station.timezone, year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(now());
    const { year, month, day } = Object.fromEntries(parts.map(part => [part.type, part.value]));
    if (date >= `${year}-${month}-${day}`) fail('NOT_PAST_DATE', 'Use a completed calendar date at the station.');

    const archive = new URL('https://www.ncei.noaa.gov/access/services/data/v1');
    archive.search = new URLSearchParams({
      dataset: 'daily-summaries', stations: station.archive, startDate: date, endDate: date,
      dataTypes: 'TMAX,TMIN,PRCP', units: 'metric', format: 'json', includeAttributes: 'true'
    });
    const cf6 = new URL('https://mesonet.agron.iastate.edu/json/cf6.py');
    cf6.search = new URLSearchParams({ station: station.cf6, year: date.slice(0, 4) });
    startSource();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    const cf6Read = readWeather(cf6, 512_000, deadline);
    const reads = await Promise.allSettled([readDailySummary(archive, station, date, deadline, cf6Read), cf6Read]);
    const rejected = reads.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    const [daily, report] = reads.map(result => result.value);
    if (!Array.isArray(daily.data) || !Array.isArray(report.data?.results)) invalid();
    const rows = report.data.results.filter(row => row?.valid === date);
    if (daily.data.length === 0 || rows.length === 0) fail('WEATHER_OBSERVATION_MISSING', 'Both archives must publish the exact station date.', 503);
    const [record] = daily.data, [reference] = rows;
    if (daily.data.length !== 1 || record?.STATION !== station.archive || record.DATE !== date ||
        rows.length !== 1 || reference.station !== station.cf6 || !Number.isInteger(reference.high) ||
        !Number.isInteger(reference.low) || typeof reference.product !== 'string' ||
        !/^\d{12}-[A-Z0-9]{4}-[A-Z0-9]{6}-CF6[A-Z0-9]{3}$/.test(reference.product) ||
        !reference.product.endsWith('CF6' + station.cf6.slice(1))) invalid();
    const temp_max_c = metric(record, 'TMAX', -90, 60), temp_min_c = metric(record, 'TMIN', -90, 60);
    const precipitation_mm = metric(record, 'PRCP', 0, 2000);
    const trace = record.PRCP_ATTRIBUTES.startsWith('T,');
    const refPrecip = reference.precip === 'T' ? 0 : reference.precip;
    if (temp_min_c > temp_max_c || reference.low > reference.high ||
        typeof refPrecip !== 'number' || !Number.isFinite(refPrecip) || refPrecip < 0 || (trace && precipitation_mm !== 0)) invalid();
    if (Math.abs(fahrenheitToCelsius(reference.high) - temp_max_c) > 0.050001 ||
        Math.abs(fahrenheitToCelsius(reference.low) - temp_min_c) > 0.050001 ||
        Math.abs(refPrecip * 25.4 - precipitation_mm) > 0.050001 ||
        trace !== (reference.precip === 'T')) {
      fail('WEATHER_SOURCE_DISAGREEMENT', 'Daily station summaries disagree beyond reporting precision.', 503);
    }
    if (reference.wxcodes !== null && (typeof reference.wxcodes !== 'string' || !/^[0-9X]{1,12}$/.test(reference.wxcodes))) invalid();
    const condition = reference.wxcodes === null ? 'No weather phenomenon code listed in the CF6 report'
      : `NWS CF6 weather phenomenon codes: ${reference.wxcodes.split('').join(', ')}`;
    return {
      answer: { location: station.name, date, temp_max_c, temp_min_c, precipitation_mm, condition },
      policy: { coverage: 'One explicitly identified weather station and its reported calendar day.', precipitation_mm: 'Source daily amount; see evidence.precipitation_trace for a trace reported as zero.' },
      result: { status: 'ok', verified_answer: true, fallback: false, station: station.archive, cf6_station: station.cf6, cf6_product: reference.product, precipitation_trace: trace, sources: [daily.source, report.source] }
    };
  }

  async function arbitrumGasReads(rpc, network) {
    const heads = await rpc.both([{ method: 'eth_chainId' }, { method: 'eth_getBlockByNumber', params: ['latest', false] }]);
    const heights = heads.map(([id, block]) => {
      if (quantity(id) !== network.chainId) fail('RPC_CHAIN_MISMATCH', 'RPC chain identity differs from the requested chain.', 503);
      return quantity(block?.number);
    });
    const lower = heights[0] < heights[1] ? heights[0] : heights[1];
    if (lower < 2n || heights.some(height => height - lower > network.transactionHeadSkew)) {
      fail('GAS_HEAD_DIVERGENCE', 'The two Arbitrum RPC heads differ beyond the configured block bound.', 503);
    }
    const anchor = lower - 2n;
    const rows = await rpc.both([{ method: 'eth_getBlockByNumber', params: ['0x' + anchor.toString(16), false] }]);
    const parsed = rows.map(([block]) => {
      const timestamp = quantity(block?.timestamp), price = quantity(block?.baseFeePerGas);
      const age = BigInt(Math.floor(now() / 1000)) - timestamp;
      if (!/^0x[0-9a-f]{64}$/.test(block?.hash) || quantity(block.number) !== anchor || age < -10n || age > 45n || price === 0n) {
        fail('INVALID_GAS_ANCHOR', 'The Arbitrum gas base-fee block was invalid or stale.', 503);
      }
      return { hash: block.hash, timestamp, price };
    });
    const [a, b] = parsed;
    if (a.hash !== b.hash || a.timestamp !== b.timestamp || a.price !== b.price) {
      fail('GAS_SOURCE_DISAGREEMENT', 'The two Arbitrum sources disagree on the anchored block or its base fee.', 503);
    }
    return {
      rpc,
      rows: heads.map(([id, head]) => [id, '0x' + a.price.toString(16), head]),
      priceBlock: { number: anchor.toString(), hash: a.hash, timestamp: new Date(Number(a.timestamp) * 1000).toISOString() }
    };
  }

  async function gasPrice({ chain }, { signal, startSource, gasNetworks: requestNetworks }) {
    const availableNetworks = requestNetworks ?? gasNetworks;
    const name = networkName(chain, availableNetworks);
    const network = availableNetworks[name];
    startSource();
    const budget = AbortSignal.timeout(6500);
    const deadline = signal ? AbortSignal.any([signal, budget]) : budget;
    const options = { fetchImpl, signal: deadline, rpcTimeoutMs: network.reserve ? 3000 : 4500, onRpcError };
    const gasCalls = [
      { method: 'eth_chainId' }, { method: 'eth_gasPrice' }, { method: 'eth_getBlockByNumber', params: ['latest', false] }
    ];
    const read = await withRpcReserve(network, network.reserve, options,
      async rpc => name === 'arbitrum' ? arbitrumGasReads(rpc, network) : { rpc, rows: await rpc.both(gasCalls) });
    const { rpc, rows, priceBlock } = read.value;
    let { recovery } = read;
    let observedAt = now(), sources = rpc.evidence, upstream = rpc.stats();
    const parseQuote = ([chainId, price, head]) => {
      if (quantity(chainId) !== network.chainId) fail('RPC_CHAIN_MISMATCH', 'RPC chain identity differs from the requested chain.', 503);
      const headTime = quantity(head?.timestamp), age = BigInt(Math.floor(observedAt / 1000)) - headTime;
      if (age < -10n || age > 180n) fail('STALE_GAS_SOURCE', 'An RPC head is outside the freshness window.', 503);
      return { price: quantity(price), head_number: quantity(head.number).toString(), head_age_seconds: Number(age) };
    };
    let quotes = rows.map(parseQuote);
    if (quotes[0].price !== quotes[1].price && ['ethereum', 'polygon'].includes(name) && network.reserve && !recovery) {
      const reserveRpc = createRpcSession({ ...network, providers: [network.providers[0], network.reserve] }, options);
      const reserveRow = await reserveRpc.batch(1, gasCalls);
      observedAt = now();
      quotes = rows.map(parseQuote);
      const reserveQuote = parseQuote(reserveRow);
      const agreed = quotes.findIndex(quote => quote.price === reserveQuote.price);
      if (agreed >= 0) {
        recovery = { disagreeing_operator: sources[1 - agreed].operator, replacement_operator: network.reserve.operator, prior_rpc_cost: upstream };
        quotes = [quotes[agreed], reserveQuote];
        sources = [sources[agreed], reserveRpc.evidence[1]];
        upstream = reserveRpc.stats();
      }
    }
    const [{ price: wei }] = quotes;
    if (wei !== quotes[1].price) fail('GAS_SOURCE_DISAGREEMENT', 'The two live execution-gas quotes differ.', 503);
    if (wei > 100_000_000_000_000n) fail('CANONICAL_RANGE_REFUSAL', 'Gas price exceeds the concrete intent range.');
    const executionFee = 21_000n * wei;
    const answer = { chain: name, gas_price_gwei: Number((wei + 500n) / 1000n) / 1e6, as_of: new Date(observedAt).toISOString() };
    const policy = { gas_price_gwei: priceBlock
      ? 'Agreed Arbitrum L2 execution base fee at the disclosed recent canonical block, rounded to six gwei decimals. L1 data posting is separate.'
      : 'Agreed eth_gasPrice execution quote, rounded to six gwei decimals. Total transaction cost and inclusion are outside this quote.' };
    const result = { status: 'ok', verified_answer: true, fallback: false, price_wei: wei.toString(), execution_fee_wei_21000: executionFee.toString(), verification: { method: 'two_operator_exact_agreement', sources: sources.map((source, index) => ({ ...source, head_number: quotes[index].head_number, head_age_seconds: quotes[index].head_age_seconds })) }, upstream };
    if (priceBlock) result.price_block = priceBlock;
    if (recovery) result.verification.recovery = recovery;
    if (name === 'ethereum') {
      try {
        const price = await corroboratedUsdQuote('ETH', { now, read: (url, options) =>
          readMarket(url, signal, { ...options, timeoutMs: 2000, retryTransient: false }) });
        const usd = decimal(price.coinbaseExact);
        const estimate = Number(formatRatio(executionFee * usd.n, 10n ** 18n * usd.d, 6));
        if (estimate > 10_000) fail('USD_ESTIMATE_RANGE_REFUSAL', 'The USD estimate exceeds the concrete intent range.');
        answer.transfer_fee_usd = estimate;
        policy.transfer_fee_usd = 'Estimated USD execution fee for a simple 21,000-gas native ETH transfer, rounded to six decimals.';
        result.usd_estimate = { gas_units: 21_000, eth_usd: price.coinbaseExact, kraken_trade_time: price.kraken_trade_time, sources: price.sources };
      } catch (error) {
        result.usd_estimate = { unavailable_reason: error instanceof ServiceError ? error.code : 'PRICE_UNAVAILABLE' };
      }
    }
    return {
      answer, policy, result
    };
  }

  return { endpoints: MISSION_ENDPOINTS, handlers: { [MISSION_ENDPOINTS[0].path]: historicalWeather, [MISSION_ENDPOINTS[1].path]: gasPrice } };
}
