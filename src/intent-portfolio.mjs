import { trialLookup } from './trial-lookup.mjs';
import { crc32, inflateRawSync } from 'node:zlib';
import { decimal, formatRatio } from './decimal.mjs';
import { ServiceError } from './errors.mjs';
import { calendarDate, demandRoute, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';
import { portfolioCapitalization } from './intent-market.mjs';
import { generationEndpoints } from './top-demand-generation.mjs';
import { academicTitleReply } from './demand-discovery.mjs';

const dayMs = 86_400_000;
const h15Release = 'https://www.federalreserve.gov/releases/h15/';
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const rates = {
  prime: { series: 'DPRIME', name: 'US bank prime loan rate', maxAge: 14 },
  mortgage: { series: 'MORTGAGE30US', name: 'Freddie Mac 30-year fixed mortgage average', maxAge: 14 },
  mortgage15: { series: 'MORTGAGE15US', name: 'Freddie Mac 15-year fixed mortgage average', maxAge: 14 }
};

function requireFresh(observation, today, rate) {
  if (!observation || Date.parse(today) - Date.parse(observation.date) > rate.maxAge * dayMs) {
    refuse('STALE_BENCHMARK', 'The publisher has no recent observation for this benchmark.', 503);
  }
}

async function boardPrime(read, today, rate) {
  const { data, source } = await read(h15Release, { format: 'html', limit: 180_000, timeoutMs: 4500 });
  const table = /<table\b[^>]*\bid="h15table"[^>]*>([\s\S]*?)<\/table>/i.exec(data)?.[1];
  const release = /Release date:\s*([A-Za-z]+ \d{1,2}, \d{4})\s*<\//.exec(data)?.[1];
  const releaseTime = Date.parse(release + ' UTC');
  sourceCheck(table && table.includes('Instruments') && Number.isFinite(releaseTime) && releaseTime <= Date.parse(today));
  const header = /<thead>([\s\S]*?)<\/thead>/.exec(table)?.[1] ?? '';
  const columns = new Map();
  let priorDate = '';
  for (const [, col, year, month, day] of header.matchAll(/<th\b[^>]*\bid="(col\d+)"[^>]*>\s*(\d{4})<br\s*\/?>\s*([A-Z][a-z]{2})<br\s*\/?>\s*(\d{1,2})\*?\s*<\/th>/g)) {
    const monthIndex = months.indexOf(month) + 1;
    const date = `${year}-${String(monthIndex).padStart(2, '0')}-${day.padStart(2, '0')}`;
    sourceCheck(calendarDate(date) && date > priorDate && Date.parse(date) <= releaseTime && !columns.has(col));
    columns.set(col, date);
    priorDate = date;
  }
  sourceCheck(columns.size === 5);
  const rows = [...table.matchAll(/<tr>\s*<th\b[^>]*\bid="([A-Za-z0-9]+)"[^>]*>Bank prime loan\s*(?:<a\b[^>]*>\d+<\/a>\s*)*<\/th>([\s\S]*?)<\/tr>/g)];
  sourceCheck(rows.length === 1);
  const [, rowId, cells] = rows[0];
  const observed = new Map();
  for (const [, instrument, column, cell] of cells.matchAll(/<td\b[^>]*\bheaders="([^"\s]+) (col\d+)"[^>]*>([^<]*)<\/td>/g)) {
    const date = columns.get(column);
    sourceCheck(instrument === rowId && date && !observed.has(date));
    const value = cell.replaceAll('&nbsp;', ' ').trim();
    sourceCheck(value === 'n.a.' || value === '' || (/^\d{1,3}(?:\.\d{1,6})?$/.test(value) && Number(value) <= 100));
    observed.set(date, value);
  }
  sourceCheck(observed.size === columns.size);
  const latest = [...columns.values()].reverse().find(date => observed.get(date) && observed.get(date) !== 'n.a.');
  const observation = latest ? { date: latest, value: Number(observed.get(latest)), exact: observed.get(latest) } : null;
  requireFresh(observation, today, rate);
  return { ...observation, source, publication: 'Federal Reserve Board H.15' };
}

async function fredRate(read, today, cutoff, rate) {
  const { data, source } = await read(queryUrl('https://fred.stlouisfed.org/graph/fredgraph.csv', {
    id: rate.series, cosd: cutoff, coed: today
  }), { format: 'csv', limit: 8192 });
  const [header, ...rows] = data.trim().split(/\r?\n/);
  sourceCheck(header === 'observation_date,' + rate.series && rows.length > 0 && rows.length <= 36);
  let previous = '', observation;
  for (const row of rows) {
    const [date, value, ...extra] = row.split(',');
    sourceCheck(!extra.length && calendarDate(date) && date >= cutoff && date <= today && date > previous && typeof value === 'string');
    previous = date;
    if (value === '' || value === '.') continue;
    sourceCheck(/^\d{1,3}(?:\.\d{1,6})?$/.test(value) && Number(value) <= 100);
    observation = { date, value: Number(value), exact: value };
  }
  requireFresh(observation, today, rate);
  return { ...observation, source, publication: 'FRED' };
}

async function publishedRate(key, { read, now }) {
  const rate = rates[key];
  const timestamp = now();
  const today = new Date(timestamp).toISOString().slice(0, 10);
  const cutoff = new Date(timestamp - 35 * dayMs).toISOString().slice(0, 10);
  let observation;
  if (key === 'prime') {
    try {
      observation = await boardPrime(read, today, rate);
    } catch (error) {
      if (!(error instanceof ServiceError) || !['INVALID_SOURCE_RESULT', 'SOURCE_UNAVAILABLE', 'STALE_BENCHMARK'].includes(error.code)) throw error;
      observation = await fredRate(read, today, cutoff, rate);
    }
  } else {
    observation = await fredRate(read, today, cutoff, rate);
  }
  return { ...observation, name: rate.name, series: rate.series };
}

async function loanRate({ rate }, ctx) {
  const label = inputText(rate, 'benchmark rate').toLowerCase().replace(/^the\s+/, '');
  const key = /^(?:dprime|(?:us )?bank prime loan rate|prime)$/.test(label) ? 'prime'
    : /^(?:mortgage30us|freddie mac 30-year fixed(?:-rate)? mortgage average(?: \(latest weekly pmms\))?)$/.test(label) ? 'mortgage'
    : /^(?:mortgage15us|freddie mac 15-year fixed(?:-rate)? mortgage average(?: \(latest weekly pmms\))?)$/.test(label) ? 'mortgage15' : null;
  if (!key) refuse('UNSUPPORTED_BENCHMARK', 'Use US bank prime loan rate or a Freddie Mac 15-year or 30-year fixed mortgage average.');
  const observation = await publishedRate(key, ctx);
  return ctx.answer({ rate_pct: observation.value }, { scope: 'Latest published benchmark in percent. No personalized lender quote.' },
    [observation.source], { benchmark: observation.name, series: observation.series, observed_on: observation.date, publication: observation.publication });
}

async function compareRates({ task }, ctx) {
  if (!/^compare (?:the )?us bank prime loan rate (?:with|and) (?:the )?freddie mac 30-year fixed mortgage average\.?$/i.test(inputText(task, 'task'))) {
    refuse('UNSUPPORTED_AGENT_TASK', 'Use Compare US bank prime loan rate with Freddie Mac 30-year fixed mortgage average.');
  }
  const [prime, mortgage] = await Promise.all([publishedRate('prime', ctx), publishedRate('mortgage', ctx)]);
  const a = decimal(prime.exact), b = decimal(mortgage.exact);
  const gap = formatRatio(b.n * a.d - a.n * b.d, a.d * b.d, 4);
  return ctx.answer({ status: 'completed', result: `Prime was ${prime.value}% on ${prime.date}. The mortgage survey was ${mortgage.value}% on ${mortgage.date}. Mortgage minus prime was ${gap} percentage points.`,
    steps: ['Read the US bank prime series', 'Read the Freddie Mac mortgage survey', 'Subtract prime from the mortgage average'],
    brief: `Mortgage minus prime was ${gap} percentage points.`, sources: [prime.source.source_url, mortgage.source.source_url] },
  { scope: 'Compare two published benchmarks at their own observation dates using exact decimal arithmetic.' }, [prime.source, mortgage.source],
  { observations: [prime, mortgage].map(({ series, date, exact, publication }) => ({ series, date, rate_pct: exact, publication })) });
}

const fedexShipDocs = 'https://developer.fedex.com/api/en-se/catalog/ship/docs.html';
const fedexHomeUS = {
  min: 1, max: 5, verified_on: '2026-11-25',
  service_guide: 'https://www.fedex.com/content/dam/fedex/us-united-states/services/Service_Guide_2026.pdf',
  regional_map: 'https://www.fedex.com/grd/maps/ShowMapEntry.do'
};
const amtrakUrl = 'https://www.amtrak.com/planning-booking/changes-refunds/refund-and-cancellation-policy.html';
const contiguous = new Set('AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '));
const stateCodes = new Map(Object.entries({
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT',
  Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID',
  Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME',
  Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO',
  Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM',
  'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR',
  Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN',
  Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV',
  Wisconsin: 'WI', Wyoming: 'WY'
}).map(([name, code]) => [name.toUpperCase(), code]));
const alaskaHawaii = new Set(['AK', 'HI']);

function visiblePolicy(html) {
  return html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ').replace(/&ndash;|&#8211;|–/g, '-').replace(/\s+/g, ' ');
}

function fedexService(carrier, delivery = false) {
  const name = inputText(carrier, 'carrier').toLowerCase().replace(/\s+/g, ' ');
  if (name === 'fedex home delivery') return 'FedEx Home Delivery';
  if (name === 'fedex ground') return 'FedEx Ground';
  if (delivery) {
    if (/^fedex 2[ -]?day$/.test(name)) return 'FedEx 2Day';
    if (/^fedex 2[ -]?day a\.?\s*m\.?$/.test(name)) return 'FedEx 2Day A.M.';
    if (name === 'fedex express saver') return 'FedEx Express Saver';
  }
  refuse('UNSUPPORTED_CARRIER_SERVICE', delivery
    ? 'Specify FedEx Ground, Home Delivery, 2Day, 2Day A.M. or Express Saver.'
    : 'Specify FedEx Home Delivery or FedEx Ground.');
}

const fedexExpressCodes = new Map([
  ['FedEx 2Day', 'FEDEX_2_DAY'], ['FedEx 2Day A.M.', 'FEDEX_2_DAY_AM'], ['FedEx Express Saver', 'FEDEX_EXPRESS_SAVER']
]);

async function serviceWindow(service, read, alaskaOrHawaii = false) {
  const ground = service === 'FedEx Ground';
  const { data, source } = await read(fedexShipDocs, { format: 'html', limit: 524_288 });
  const policy = visiblePolicy(data);
  const serviceCode = fedexExpressCodes.get(service);
  if (serviceCode) {
    const windows = policy.matchAll(/FedEx (2Day[^\p{L}\p{N}]+A\.M\.|2Day|Express Saver)[^\p{L}\p{N}]+FedEx provides (second|third) business day delivery [^\[]{1,500}\[Service ENUM\s*:\s*(FEDEX_2_DAY(?:_AM)?|FEDEX_EXPRESS_SAVER)\]/giu);
    const matching = [...windows].filter(([, label, , code]) =>
      code.toUpperCase() === serviceCode &&
      'fedex ' + label.replace(/[^\p{L}\p{N}.]+/gu, ' ').toLowerCase() === service.toLowerCase());
    sourceCheck(matching.length === 1);
    const days = matching[0][2].toLowerCase() === 'second' ? 2 : 3;
    return { min: days, max: days, source, serviceCode };
  }
  const window = ground
    ? /Business Delivery via Ground FedEx Ground[^\p{L}\p{N}]+FedEx provides day-definite delivery in (\d+)\s*-\s*(\d+) business days \((\d+)\s*-\s*(\d+) business days to and from Alaska and Hawaii\).{0,625}?\[Service ENUM\s*:\s*FEDEX_GROUND\]/iu.exec(policy)
    : /FedEx Home Delivery[^\p{L}\p{N}]+Day-definite residential delivery in (\d+)\s*-\s*(\d+) business days(?: \((\d+)\s*-\s*(\d+) business days to and from Alaska and Hawaii\))?.{0,625}?\[Service ENUM\s*:\s*GROUND_HOME_DELIVERY\]/iu.exec(policy);
  sourceCheck(window && (ground || /Shipment can originate from and be delivered to 50 States within U\.S\./i.test(window[0])));
  const [min, max] = window.slice(alaskaOrHawaii ? 3 : 1, alaskaOrHawaii ? 5 : 3).map(Number);
  sourceCheck(min > 0 && max >= min && max <= 60);
  return { min, max, source };
}

async function carrierArea({ carrier, area }, ctx) {
  const service = fedexService(carrier);
  const destination = inputText(area, 'delivery area').toUpperCase();
  if (!contiguous.has(destination) && !/^CONTIGUOUS (?:US|U\.S\.)$/.test(destination)) {
    refuse('UNSUPPORTED_CARRIER_AREA', 'Use a contiguous US state abbreviation or Contiguous US.');
  }
  const policy = await serviceWindow(service, ctx.read);
  const destinationType = service === 'FedEx Ground' ? 'business' : 'residential';
  return ctx.answer({ carrier: service, area: destination, serviceable: true, services: [service] },
    { scope: 'Published regional service coverage for ' + destinationType + ' delivery. Address and parcel eligibility require a separate check.' }, [policy.source]);
}

async function deliveryWindow({ carrier, route }, ctx) {
  const service = fedexService(carrier, true);
  const states = inputText(route, 'state pair').toUpperCase().replace(/^FROM\s+/, '').replace(/\s+/g, ' ')
    .split(/ TO |\s*(?:->|→)\s*/).map(state => stateCodes.get(state) ?? state);
  if (states.length !== 2 || !states.every(state => contiguous.has(state) || alaskaHawaii.has(state)) ||
      !states.some(state => contiguous.has(state))) {
    refuse('UNSUPPORTED_DELIVERY_ROUTE', 'Use two US state names or abbreviations, with at least one in the contiguous US.');
  }
  const distant = states.some(state => alaskaHawaii.has(state));
  if (distant && fedexExpressCodes.has(service)) {
    refuse('UNSUPPORTED_DELIVERY_ROUTE', 'Use a contiguous US state pair for FedEx express service. Alaska and Hawaii require an address-specific check.');
  }
  const published = await serviceWindow(service, ctx.read, distant);
  // The year-specific US guide is more precise than the Ship API's general envelope.
  // Keep both in evidence and use the regional numbers only while the guide is current.
  const useRegionalGuide = !distant && service === 'FedEx Home Delivery' &&
    new Date(ctx.now()).getUTCFullYear() === 2026 &&
    published.min <= fedexHomeUS.min && published.max >= fedexHomeUS.max;
  const window = useRegionalGuide ? fedexHomeUS : published;
  return ctx.answer({ carrier: service, route: states.join(' to '), transit_days_min: window.min, transit_days_max: window.max, is_estimate: true },
    { scope: 'FedEx published service window in business days. ZIP-pair eligibility and delivery time require a separate check.' },
    [published.source], {
      transit_day_basis: 'business_days',
      transit_region: distant ? 'contiguous_us_to_or_from_alaska_hawaii' : 'contiguous_us',
      ...(published.serviceCode ? { service_code: published.serviceCode } : {}),
      ...(useRegionalGuide ? { regional_guide: fedexHomeUS, general_service_range: { min: published.min, max: published.max } } : {})
    });
}

async function fareRule({ fare }, ctx) {
  const name = inputText(fare, 'fare rule');
  if (!/^amtrak (?:coach )?flex(?: fare)? before departure$/i.test(name)) {
    refuse('UNSUPPORTED_FARE_RULE', 'Use Amtrak Flex before departure for tickets booked directly with Amtrak.');
  }
  const { data, source } = await ctx.read(amtrakUrl, { format: 'html', limit: 524_288 });
  const section = /Flex Fares\s+(Refunds\s*:[\s\S]{1,420}?)\s+Value Fares/i.exec(visiblePolicy(data))?.[1];
  sourceCheck(section && /Full refund to original form of payment with no fees if cancel(?:ed|led) before departure/i.test(section) &&
    /Changes\s*:\s*No fee, difference in fare may apply/i.test(section));
  return ctx.answer({ fare: 'Amtrak Flex before departure', refundable: true, change_fee: 0,
    rules: ['Cancel before departure for a full refund to the original form of payment.', 'A change carries no fee. The fare difference can apply.'] },
  { scope: 'Standard directly booked Amtrak Flex fare cancellation and change policy.' }, [source]);
}

const hubs = new Set(['NP15', 'SP15', 'ZP26']);

function oasisCsv(body) {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const u16 = offset => view.getUint16(offset, true);
  const u32 = offset => view.getUint32(offset, true);
  const end = body.length - 22;
  sourceCheck(end >= 76 && u32(end) === 0x06054b50 && u16(end + 4) === 0 && u16(end + 6) === 0 &&
    u16(end + 8) === 1 && u16(end + 10) === 1 && u16(end + 20) === 0);
  const directory = u32(end + 16), directorySize = u32(end + 12);
  sourceCheck(directory >= 30 && directory + directorySize === end && directorySize >= 46 && u32(directory) === 0x02014b50);
  const packed = u32(directory + 20), expected = u32(directory + 24), centralNameSize = u16(directory + 28);
  const nameSize = u16(26), dataStart = 30 + nameSize + u16(28);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  sourceCheck(u32(0) === 0x04034b50 && u16(8) === 8 && u16(directory + 10) === 8 && !(u16(6) & 1) &&
    u16(6) === u16(directory + 8) && u32(directory + 42) === 0 && expected > 0 && expected <= 131_072 &&
    dataStart + packed <= directory && nameSize === centralNameSize && 46 + centralNameSize <= directorySize);
  const name = decoder.decode(body.subarray(30, 30 + nameSize));
  if (/\.xml$/i.test(name)) refuse('GRID_INTERVAL_UNAVAILABLE', 'CAISO did not return a price file for this interval.', 503);
  sourceCheck(/^[A-Za-z0-9_.-]+\.csv$/.test(name) && name === decoder.decode(body.subarray(directory + 46, directory + 46 + centralNameSize)));
  let decoded;
  try { decoded = inflateRawSync(body.subarray(dataStart, dataStart + packed), { maxOutputLength: 131_072 }); }
  catch { sourceCheck(false); }
  sourceCheck(decoded.length === expected && crc32(decoded) === u32(directory + 16));
  try { return decoder.decode(decoded); } catch { sourceCheck(false); }
}

async function gridPrice({ node_or_zone, interval_start }, { read, answer, now }) {
  const node = inputText(node_or_zone, 'CAISO trading hub').toUpperCase();
  const hub = /^TH_([A-Z0-9]+)_GEN-APND$/.exec(node)?.[1] ?? node;
  if (!hubs.has(hub)) refuse('UNSUPPORTED_CAISO_HUB', 'Use CAISO trading hub NP15, SP15 or ZP26.');
  const interval = inputText(interval_start, 'settlement interval');
  const start = Date.parse(interval);
  const zonedTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::00(?:\.0{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i;
  if (!calendarDate(interval.slice(0, 10)) || !zonedTime.test(interval) ||
      !Number.isFinite(start) || start % 3_600_000 || start < now() - 900 * dayMs || start > now() + 2 * dayMs) {
    refuse('INVALID_SETTLEMENT_INTERVAL', 'Use an exact CAISO day-ahead hourly interval with timezone, within the available recent archive.');
  }
  const iso = new Date(start).toISOString().replace('.000Z', 'Z');
  const oasisTime = timestamp => new Date(timestamp).toISOString().slice(0, 16).replaceAll('-', '') + '-0000';
  const fullNode = `TH_${hub}_GEN-APND`;
  const { data, source } = await read(queryUrl('https://oasis.caiso.com/oasisapi/SingleZip', {
    queryname: 'PRC_LMP', startdatetime: oasisTime(start), enddatetime: oasisTime(start + 3_600_000),
    version: 12, market_run_id: 'DAM', node: fullNode, resultformat: 6
  }), { format: 'bytes', limit: 131_072 });
  const [header, ...rows] = oasisCsv(data).trim().split(/\r?\n/);
  const keys = header.split(',');
  sourceCheck(new Set(keys).size === keys.length && ['INTERVALSTARTTIME_GMT','INTERVALENDTIME_GMT','NODE_ID','MARKET_RUN_ID','LMP_TYPE','XML_DATA_ITEM','MW'].every(key => keys.includes(key)));
  const prices = [];
  for (const line of rows) {
    const values = line.split(',');
    sourceCheck(values.length === keys.length);
    const row = Object.fromEntries(keys.map((key, i) => [key, values[i]]));
    if (row.LMP_TYPE !== 'LMP') continue;
    sourceCheck(row.XML_DATA_ITEM === 'LMP_PRC' && row.NODE_ID === fullNode && row.MARKET_RUN_ID === 'DAM' &&
      Date.parse(row.INTERVALSTARTTIME_GMT) === start && Date.parse(row.INTERVALENDTIME_GMT) === start + 3_600_000 &&
      /^-?\d+(?:\.\d{1,6})?$/.test(row.MW));
    prices.push(Number(row.MW));
  }
  if (!prices.length) refuse('GRID_INTERVAL_UNAVAILABLE', 'CAISO did not publish the requested hub and interval.', 503);
  sourceCheck(prices.length === 1 && prices[0] >= -2000 && prices[0] <= 20000);
  return answer({ lmp_usd_per_mwh: prices[0], node_or_zone: fullNode, market: 'DAM', interval_start: iso, currency: 'USD' },
    { scope: 'Published CAISO day-ahead total LMP for the exact UTC settlement hour and trading hub.' }, [source]);
}

const eth = '0x' + 'e'.repeat(40);
const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const oneEth = '1000000000000000000';

/** The same pair written other ways ("eth-usdc", "ETH → USDC", "sell 1 ETH for USDC", "WETH/USDC") maps to one key; any other pair stays unsupported. */
export function swapPairKey(value) {
  const tokens = String(value ?? '').toUpperCase().match(/[A-Z]{2,6}/g) ?? [];
  const symbols = tokens.filter(token => !['SELL', 'FOR', 'TO', 'SWAP', 'INTO', 'ETHEREUM', 'ONE', 'EXACTLY', 'THE'].includes(token))
    .map(token => token === 'WETH' ? 'ETH' : token);
  return symbols.length === 2 && String(value).length <= 80 ? symbols.join('/') : '';
}

async function compareSwap({ pair }, { read, answer }) {
  if (swapPairKey(pair) !== 'ETH/USDC') refuse('UNSUPPORTED_SWAP_PAIR', 'Use ETH/USDC for exactly one ETH on Ethereum mainnet.');
  const unavailable = error => {
    if (error.code !== 'SOURCE_UNAVAILABLE') throw error;
    return null;
  };
  const [kyber, velora] = await Promise.all([
    read(queryUrl('https://aggregator-api.kyberswap.com/ethereum/api/v1/routes', { tokenIn: eth, tokenOut: usdc, amountIn: oneEth }),
      { limit: 131_072, timeoutMs: 4500, headers: { 'x-client-id': 'ReferenceForge' } }).catch(unavailable),
    read(queryUrl('https://api.paraswap.io/prices', { srcToken: eth, destToken: usdc, amount: oneEth, srcDecimals: 18, destDecimals: 6, side: 'SELL', network: 1, version: '6.2' }),
      { limit: 131_072, timeoutMs: 4500 }).catch(unavailable)
  ]);
  if (!kyber && !velora) refuse('SOURCE_UNAVAILABLE', 'Two independent exchange quotes are required.', 503);
  const sources = [], candidates = [];
  if (kyber) {
    const k = kyber.data?.data?.routeSummary;
    sourceCheck(kyber.data?.code === 0 && k?.tokenIn?.toLowerCase() === eth && k?.tokenOut?.toLowerCase() === usdc && k.amountIn === oneEth);
    candidates.push(['KyberSwap', k.amountOut]);
    sources.push(kyber.source);
  }
  const v = velora?.data?.priceRoute;
  if (velora) {
    sourceCheck(v?.network === 1 && v.srcToken?.toLowerCase() === eth && v.destToken?.toLowerCase() === usdc && v.srcAmount === oneEth &&
      v.srcDecimals === 18 && v.destDecimals === 6 && v.side === 'SELL');
    candidates.push(['Velora', v.destAmount]);
    sources.push(velora.source);
  }
  if (candidates.length === 1) {
    const native = '0x' + '0'.repeat(40);
    const { data, source } = await read(queryUrl('https://li.quest/v1/quote', {
      fromChain: 1, toChain: 1, fromToken: native, toToken: usdc, fromAmount: oneEth,
      fromAddress: '0x000000000000000000000000000000000000dEaD', allowExchanges: 'sushiswap'
    }), { limit: 65536, timeoutMs: 4500 });
    const { action, estimate } = data ?? {};
    sourceCheck(data?.tool === 'sushiswap' && estimate?.tool === 'sushiswap' &&
      action?.fromChainId === 1 && action.toChainId === 1 && action.fromToken?.address === native && action.fromToken.decimals === 18 &&
      action.toToken?.address?.toLowerCase() === usdc && action.toToken.decimals === 6 &&
      action.fromAmount === oneEth && estimate.fromAmount === oneEth &&
      Array.isArray(estimate.feeCosts) && estimate.feeCosts.every(fee => fee.included === true || fee.amount === '0'));
    candidates.push(['SushiSwap via LI.FI', estimate.toAmount]);
    sources.push(source);
  }
  const quotes = candidates.map(([venue, raw]) => {
    sourceCheck(typeof raw === 'string' && /^[1-9]\d{0,11}$/.test(raw));
    return { venue, amount_out: Number(raw) };
  }).sort((a, b) => b.amount_out - a.amount_out);
  if (quotes[0].amount_out / quotes[1].amount_out > 1.02) refuse('SWAP_QUOTE_DISAGREEMENT', 'Two comparable route quotes differed by more than 2%.', 503);
  return answer({ amount_out: quotes[0].amount_out }, { scope: 'Higher estimated USDC output for the same input from two live quotes before gas, including any provider fees reflected in the estimate.' },
    sources, { pair, selected: quotes[0].venue, quotes, ...(v ? { ethereum_block_reported_by_velora: v.blockNumber } : {}) });
}

function splitPayment({ task }, { answer }) {
  const match = /^allocate USD (0|[1-9]\d{0,7})\.(\d{2}) across (\d{1,2}) equal invoices$/i.exec(inputText(task, 'allocation task'));
  const count = Number(match?.[3] ?? 0);
  if (!match || count < 2 || count > 20) refuse('UNSUPPORTED_ALLOCATION', 'Use Allocate USD 12.34 across 3 equal invoices, with 2 to 20 invoices.');
  const cents = BigInt(match[1] + match[2]), base = cents / BigInt(count), rest = cents % BigInt(count);
  const allocations = Array.from({ length: count }, (_, i) => formatRatio(base + (BigInt(i) < rest ? 1n : 0n), 100n, 2));
  return answer({ status: 'completed', result: `USD ${allocations.join(', ')}`, steps: ['Convert the amount to integer cents', 'Divide evenly and allocate any remaining cents in order'],
    brief: `Allocated USD ${match[1]}.${match[2]} across ${count} invoices.` },
  { scope: 'Exact-cent allocation plan from the caller-supplied total. No payment is executed.' }, [], { allocations });
}

function paymentQuality({ task, result }, { answer }) {
  const expected = /^verify payment ([A-Z0-9-]{1,24}) (USD|EUR|CAD) (0|[1-9]\d{0,7})\.(\d{2})$/i.exec(inputText(task, 'verification task'));
  if (!expected) refuse('UNSUPPORTED_PAYMENT_TASK', 'Use Verify payment INV-42 USD 120.50.');
  const row = /^([A-Z0-9-]{1,24})\|(USD|EUR|CAD)\|(0|[1-9]\d{0,7})\.(\d{2})\|(settled|pending|failed)$/i.exec(inputText(result, 'payment result'));
  if (!row) refuse('INVALID_PAYMENT_RESULT', 'Use a result such as INV-42|USD|120.50|settled.');
  const identity = row[1].toUpperCase() === expected[1].toUpperCase() && row[2].toUpperCase() === expected[2].toUpperCase();
  const amount = row[3] + row[4] === expected[3] + expected[4];
  const settled = row[5].toLowerCase() === 'settled';
  const score = identity ? 4 + (amount ? 3 : 0) + (settled ? 3 : 0) : 0;
  const verdict = score === 10 ? 'satisfies' : identity ? 'partially_satisfies' : 'fails';
  return answer({ verdict, score, reason: !identity ? 'Payment reference or currency differs.' :
    `Reference and currency match. Amount ${amount ? 'matches' : 'differs'}. Settlement is ${settled ? 'present' : 'unconfirmed'}.` },
  { scope: 'Compare a caller-supplied structured payment result with an explicit verification task. No independent payment attestation.' }, []);
}

const chatCompletion = generationEndpoints.find(endpoint => endpoint.intent === 'CHAT_COMPLETION_GENERAL');

async function groundedChat(params, ctx) {
  const trial = await trialLookup(params.message, ctx.read);
  if (trial) return ctx.answer({ reply: trial.text + ' ' + trial.link, brief: trial.brief, ...(trial.verdict ? { verdict: trial.verdict } : {}) }, trial.policy, [trial.source]);
  const message = inputText(params.message, 'chat message');
  const publication = await academicTitleReply(message, ctx);
  if (publication) return publication;
  if (!/^Fact check:\s*\S/i.test(message)) {
    refuse('UNSUPPORTED_GROUNDED_CHAT', 'Ask for a title by DOI or use Fact check: with an exact supported SEC, corporate status or NVD claim.');
  }
  const response = await chatCompletion.handler(params, ctx);
  if (response.result.verified_answer !== true) refuse('UNSUPPORTED_GROUNDED_CHAT', 'The fact-check claim falls outside the supported sources.');
  return response;
}

export const portfolioEndpoints = [
  demandRoute('LOAN_INTEREST_RATE_QUOTE_GENERAL', 'published-loan-benchmark', [1, 1], 'Published US bank prime or Freddie Mac 30-year mortgage benchmark.',
    [parameter('rate', 'US bank prime loan rate or Freddie Mac 30-year fixed mortgage average.')], { rate_pct: 'percent' }, loanRate),
  demandRoute('AGENT_TASK_GENERAL', 'compare-loan-benchmarks', [3, 3], 'Read two official lending benchmarks and compare their published rates.',
    [parameter('task', 'Compare US bank prime loan rate with Freddie Mac 30-year fixed mortgage average.')],
    { result: null, status: null, steps: null, sources: null, brief: null }, compareRates),
  demandRoute('CARRIER_SERVICEABILITY_GENERAL', 'fedex-residential-coverage', [3, 3], 'Published FedEx Home Delivery regional coverage for residential destinations in the contiguous US.',
    [parameter('carrier', 'FedEx Home Delivery.'), parameter('area', 'Contiguous US or an exact contiguous US state abbreviation.')],
    { carrier: null, area: null, serviceable: null, services: null }, carrierArea),
  demandRoute('DELIVERY_WINDOW_VERIFY_GENERAL', 'fedex-residential-window', [4, 4], 'Published residential Home Delivery service estimate for two contiguous US states.',
    [parameter('carrier', 'FedEx Home Delivery.'), parameter('route', 'Two contiguous US state abbreviations, for example CA to NY.')],
    { carrier: null, transit_days_max: 'days', transit_days_min: 'days', route: null, is_estimate: null }, deliveryWindow),
  demandRoute('FARE_RULE_VERIFY_GENERAL', 'amtrak-flex-fare', [3, 3], 'Check directly booked Amtrak Flex fare terms before departure.',
    [parameter('fare', 'Amtrak Flex before departure.')], { fare: null, refundable: null, change_fee: 'currency units', rules: null }, fareRule),
  demandRoute('GRID_POWER_PRICE_GENERAL', 'caiso-day-ahead-lmp', [3, 3], 'CAISO day-ahead total LMP for an exact settlement hour at NP15, SP15 or ZP26.',
    [parameter('node_or_zone', 'NP15, SP15 or ZP26.'), parameter('interval_start', 'Exact hourly time with timezone.')],
    { lmp_usd_per_mwh: 'USD per MWh', node_or_zone: null, market: null, interval_start: null, currency: null }, gridPrice),
  demandRoute('OPTIMAL_EXECUTION_ROUTE_GENERAL', 'ethereum-eth-usdc-route', [4, 4], 'Compare two read-only Ethereum quotes for selling exactly one ETH for USDC.',
    [parameter('pair', 'ETH/USDC.')], { amount_out: 'USDC base units (6 decimals)' }, compareSwap),
  demandRoute('FINANCIAL_DATA_GENERAL', 'verified-crypto-cap', [3, 3], 'Published BTC, ETH or SOL capitalization with a source-consistency check.',
    [parameter('asset', 'BTC, ETH or SOL.')], { asset: null, market_cap_usd: 'USD', volume_24h_usd: 'USD', metrics: null, as_of: null }, portfolioCapitalization),
  demandRoute('TASK_COMPLETION_GENERAL', 'allocate-invoice-total', [3, 3], 'Allocate a USD total exactly to cents among a requested count of equal invoices.',
    [parameter('task', 'Allocate USD 12.34 across 3 equal invoices.')], { result: null, status: null, steps: null, brief: null }, splitPayment),
  demandRoute('TASK_EXECUTION_QUALITY_GENERAL', 'verify-payment-result', [4, 4], 'Judge an explicit payment verification result against its requested reference, currency, amount and settled status.',
    [parameter('task', 'Verify payment INV-42 USD 120.50.'), parameter('result', 'INV-42|USD|120.50|settled.')],
    { verdict: null, reason: null, score: 'score (0-10)' }, paymentQuality),
  demandRoute('CHAT_COMPLETION_GENERAL', 'grounded-chat', [3, 3], 'Return a source-cited reply to an explicit, supported fact-check message.',
    [parameter('message', 'Fact check: followed by a supported SEC, corporate-status or NVD claim.')],
    { reply: null, brief: null }, groundedChat, ['verdict'])
];
