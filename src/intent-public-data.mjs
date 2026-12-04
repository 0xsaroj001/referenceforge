import { USDC_CONTRACTS, ETHEREUM_USDT } from './onchain/input.mjs';
import { digest } from './onchain/rpc.mjs';
import { calendarDate, demandRoute, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';

const nhlApi = 'https://api-web.nhle.com/v1/';
const fifaFinalsByYear = {
  '2002': { date: '2002-06-30', winner: ['Brazil', 'BRA'], runnerUp: ['Germany', 'GER'], score: [2, 0] },
  '2006': { date: '2006-07-09', winner: ['Italy', 'ITA'], runnerUp: ['France', 'FRA'], score: [1, 1], penalties: [5, 3] },
  '2010': { date: '2010-07-11', winner: ['Spain', 'ESP'], runnerUp: ['Netherlands', 'NED'], score: [1, 0] },
  '2014': { date: '2014-07-13', winner: ['Germany', 'GER'], runnerUp: ['Argentina', 'ARG'], score: [1, 0] },
  '2018': { date: '2018-07-15', winner: ['France', 'FRA'], runnerUp: ['Croatia', 'CRO'], score: [4, 2] },
  '2022': { date: '2022-12-18', winner: ['Argentina', 'ARG'], runnerUp: ['France', 'FRA'], score: [3, 3], penalties: [4, 2] }
};
const fifaFinals = 'https://www.fifa.com/en/member-associations/france/articles/watch-match-highlights-full-replays-previous-fifa-world-cup-finals';
const fifaChampions = 'https://www.fifa.com/en/tournaments/mens/worldcup/articles/world-cup-champions-1982-2026-italy-argentina-germany-brazil-france-spain';

async function finalNhl(id, ctx) {
  const { finalNhlRecords, now } = ctx;
  const cached = finalNhlRecords?.get(id);
  const at = now();
  if (cached && at >= Date.parse(cached.record.source.fetched_at) && at < cached.expires) {
    return { ...cached.record, source: { ...cached.record.source, cache_hit: true } };
  }
  const { data, source, reusableUntil } = await ctx.read(nhlApi + 'gamecenter/' + id + '/landing', { limit: 524_288, reuseLimitMs: 30_000 });
  sourceCheck(data?.id === Number(id) && calendarDate(data.gameDate) && typeof data.gameState === 'string');
  if (!['OFF', 'FINAL'].includes(data.gameState)) refuse('GAME_NOT_FINAL', 'The NHL has not published a final result for this game.');
  const [home, away] = [data.homeTeam, data.awayTeam];
  sourceCheck([home, away].every(team => /^[A-Z]{2,4}$/.test(team?.abbrev) && Number.isSafeInteger(team.score) &&
    team.score >= 0 && team.score <= 50) && home.abbrev !== away.abbrev && home.score !== away.score);
  const record = { home: { abbrev: home.abbrev, score: home.score }, away: { abbrev: away.abbrev, score: away.score },
    winner: home.score > away.score ? home.abbrev : away.abbrev, date: data.gameDate, source };
  if (finalNhlRecords && reusableUntil > now()) {
    finalNhlRecords.delete(id);
    if (finalNhlRecords.size >= 64) finalNhlRecords.delete(finalNhlRecords.keys().next().value);
    finalNhlRecords.set(id, { expires: reusableUntil, record });
  }
  return record;
}

function nhlTeamLabel(name) {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[.'’]/g, '').replace(/\s+/g, ' ').trim();
}

function scheduledNhlTeam(team) {
  const place = team?.placeName?.default, nickname = team?.commonName?.default;
  sourceCheck(typeof team?.abbrev === 'string' && /^[A-Z]{2,4}$/.test(team.abbrev) &&
    typeof place === 'string' && place.trim() && typeof nickname === 'string' && nickname.trim());
  const name = place + ' ' + nickname;
  return { name, abbrev: team.abbrev, labels: [name, nickname, team.abbrev].map(nhlTeamLabel) };
}

async function findNhlMatchup(input, ctx) {
  const dateFirst = /^(\d{4}-\d{2}-\d{2})[ ,]+(.+)$/.exec(input);
  const dateLast = /^(.+?)(?:\s+on\s+|,\s*|\s+)(\d{4}-\d{2}-\d{2})$/i.exec(input);
  const date = dateFirst?.[1] ?? dateLast?.[2];
  const teams = dateFirst?.[2] ?? dateLast?.[1] ?? '';
  const pair = /^(\p{L}[\p{L}\p{M} .'’-]*?)\s+(vs\.?|versus|at|@)\s+(\p{L}[\p{L}\p{M} .'’-]*)$/iu.exec(teams);
  if (!pair || !calendarDate(date)) {
    refuse('UNSUPPORTED_GAME_ID', 'Use an NHL game ID or a matchup with its date, such as Edmonton Oilers vs Florida Panthers on 2024-06-24.');
  }
  const first = nhlTeamLabel(pair[1]), second = nhlTeamLabel(pair[3]);
  if (first === second) refuse('INVALID_NHL_MATCHUP', 'Supply two distinct NHL teams.');
  const awayFirst = /^(?:at|@)$/i.test(pair[2]);
  const { data, source } = await ctx.read(nhlApi + 'schedule/' + date);
  sourceCheck(Array.isArray(data?.gameWeek));
  const days = data.gameWeek.filter(day => day?.date === date);
  sourceCheck(days.length === 1 && Array.isArray(days[0].games) && days[0].numberOfGames === days[0].games.length);
  const matches = [];
  for (const scheduled of days[0].games) {
    sourceCheck(Number.isSafeInteger(scheduled?.id) && /^\d{10}$/.test(String(scheduled.id)));
    const home = scheduledNhlTeam(scheduled.homeTeam), away = scheduledNhlTeam(scheduled.awayTeam);
    sourceCheck(home.abbrev !== away.abbrev);
    if ((away.labels.includes(first) && home.labels.includes(second)) ||
        (!awayFirst && home.labels.includes(first) && away.labels.includes(second))) {
      matches.push({ id: String(scheduled.id), home, away });
    }
  }
  if (matches.length !== 1) {
    refuse(matches.length ? 'AMBIGUOUS_NHL_MATCHUP' : 'NHL_MATCHUP_NOT_FOUND',
      'Supply two NHL teams that identify exactly one official game on the requested date.');
  }
  return { ...matches[0], date, source };
}

async function game({ game }, ctx) {
  const input = inputText(game, 'NHL game').replace(/^NHL\s+/i, '');
  const id = /^\d{10}$/.test(input) ? input : null;
  const matchup = id ? null : await findNhlMatchup(input, ctx);
  const gameId = id ?? matchup.id;
  const { home, away, winner, date, source } = await finalNhl(gameId, ctx);
  if (matchup) sourceCheck(date === matchup.date && home.abbrev === matchup.home.abbrev && away.abbrev === matchup.away.abbrev);
  const homeName = matchup?.home.name ?? home.abbrev;
  const awayName = matchup?.away.name ?? away.abbrev;
  return ctx.answer({ winner: winner === home.abbrev ? homeName : awayName,
    home_team: homeName, away_team: awayName, home_score: home.score, away_score: away.score, date },
  { scope: matchup ? 'Official finalized NHL game score for the matched teams and date.' : 'Official finalized NHL game score and team abbreviations.' },
  matchup ? [matchup.source, source] : [source], { game_id: gameId });
}

async function eventOutcome({ event }, ctx) {
  const request = inputText(event, 'binary event');
  const nhl = /^NHL (\d{10}) winner ([A-Z]{2,4})$/i.exec(request);
  const nhlQuestion = /^Did ([A-Z]{2,4}) win NHL(?: game)? (\d{10})\?$/i.exec(request);
  if (nhl || nhlQuestion) {
    const { home, away, winner, date, source } = await finalNhl(nhl?.[1] ?? nhlQuestion[2], ctx);
    const candidate = (nhl?.[2] ?? nhlQuestion[1]).toUpperCase();
    if (![home.abbrev, away.abbrev].includes(candidate)) refuse('TEAM_NOT_IN_GAME', 'The named team did not participate in this game.');
    return eventResult(request, candidate === winner, winner, date, [source.source_url], [source],
      'Binary winner condition settled against the finalized official NHL game result.', ctx.answer);
  }
  const final = /^(?:Did\s+)?([\p{L}][\p{L}.' -]{1,44}?)\s+(?:won|win)\s+the\s+(20\d\d)\s+(?:men['’]s\s+)?FIFA World Cup final[?.]?$/iu.exec(request);
  if (!final || !Object.hasOwn(fifaFinalsByYear, final[2])) refuse('UNSUPPORTED_EVENT', 'Use an NHL game ID winner condition or a supported completed men’s FIFA World Cup final (2002–2022).');
  return footballFinal(request, final[1], fifaFinalsByYear[final[2]], ctx.answer);
}

function eventResult(event, won, winner, date, links, sources, scope, answer, details) {
  return answer({ event, outcome: won ? 'yes' : 'no', resolved_yes: won, winner, resolved_at: date, sources: links }, { scope }, sources, details);
}

async function footballFinal(request, team, final, answer) {
  const { winner, runnerUp, date, score, penalties } = final;
  const requested = team.trim().toUpperCase();
  const won = winner.some(label => label.toUpperCase() === requested);
  if (!won && !runnerUp.some(label => label.toUpperCase() === requested)) refuse('TEAM_NOT_IN_GAME', 'The named team did not participate in this final.');
  const links = [fifaFinals, fifaChampions];
  return eventResult(request, won, winner[0], date, links, links.map(source_url => ({ source_url, pinned_historical_record: true })),
    'Completed men’s FIFA World Cup final from the published FIFA archive. Shootouts can settle tied matches.', answer,
    { competition: 'FIFA World Cup', runner_up: runnerUp[0], match_score: score, ...(penalties ? { shootout_score: penalties } : {}),
      historical_record_sha256: await digest(JSON.stringify(final)) });
}

const mbtaRoutes = new Map([['red', 'Red'], ['orange', 'Orange'], ['blue', 'Blue'], ['green-b', 'Green-B'], ['green-c', 'Green-C'],
  ['green-d', 'Green-D'], ['green-e', 'Green-E'], ['mattapan', 'Mattapan']]);
const adverseEffects = new Set(['DELAY', 'DETOUR', 'NO_SERVICE', 'REDUCED_SERVICE', 'SERVICE_CHANGE', 'SHUTTLE', 'STOP_CLOSURE',
  'STATION_CLOSURE', 'SUSPENSION', 'SNOW_ROUTE', 'TRACK_CHANGE']);

async function travel({ route_or_flight }, { read, answer, now }) {
  const input = inputText(route_or_flight, 'MBTA line');
  const route = mbtaRoutes.get(/^MBTA (.+)$/i.exec(input)?.[1]?.toLowerCase());
  if (!route) refuse('UNSUPPORTED_TRANSIT_ROUTE', 'Use MBTA Red, Orange, Blue, Green-B/C/D/E, or Mattapan.');
  const url = queryUrl('https://api-v3.mbta.com/alerts', { 'filter[route]': route });
  const { data, source } = await read(url, { limit: 524_288 });
  sourceCheck(Array.isArray(data?.data) && !data.links?.next && data.data.every(row => row.type === 'alert'));
  const time = now();
  const active = data.data.filter(({ attributes }) => {
    sourceCheck(typeof attributes?.effect === 'string' && Array.isArray(attributes.active_period));
    return adverseEffects.has(attributes.effect) && attributes.active_period.some(({ start, end }) => {
      const from = Date.parse(start), until = end === null ? Infinity : Date.parse(end);
      sourceCheck(Number.isFinite(from) && until >= from);
      return from <= time && time < until;
    });
  });
  const summary = active.map(row => row.attributes.header).filter(value => typeof value === 'string' && value.trim());
  return answer({ route_or_flight: 'MBTA ' + route, disrupted: active.length > 0,
    status: active.length ? 'disrupted' : 'normal', reason: summary.slice(0, 3).join(' | ') || (active.length ? 'The MBTA reports active disruption.' : 'No matching active service alert.') },
  { scope: 'Current service disruption alerts for a declared MBTA rail line.' }, [source], { alert_ids: active.map(row => row.id) });
}

const waterMetrics = new Map([['discharge', ['00060', 'ft^3/s']], ['gage height', ['00065', 'ft']]]);

async function telemetry({ sensor, metric }, { read, answer, now }) {
  const id = inputText(sensor, 'USGS site').toUpperCase();
  const label = inputText(metric, 'water metric').toLowerCase();
  const supported = waterMetrics.get(label);
  if (!/^USGS-\d{8,15}$/.test(id) || !supported) refuse('UNSUPPORTED_WATER_SENSOR', 'Use a USGS station ID and either discharge or gage height.');
  const [code, unit] = supported;
  const { data, source } = await read(queryUrl('https://api.waterdata.usgs.gov/ogcapi/v1/collections/latest-continuous/items',
    { monitoring_location_id: id, parameter_code: code, limit: 12 }), { limit: 131_072 });
  sourceCheck(data?.type === 'FeatureCollection' && Array.isArray(data.features));
  if (data.links?.some(link => link.rel === 'next')) refuse('AMBIGUOUS_WATER_SENSOR', 'Too many matching sensor series.');
  const rows = data.features.map(row => row.properties).filter(row => row?.statistic_id === '00011');
  if (rows.length !== 1) refuse('AMBIGUOUS_WATER_SENSOR', 'Exactly one instantaneous measurement series must match.');
  const [row] = rows;
  const age = now() - Date.parse(row.time);
  sourceCheck(row.monitoring_location_id === id && row.parameter_code === code && row.unit_of_measure === unit &&
    typeof row.value === 'string' && /^-?\d+(?:\.\d+)?$/.test(row.value) && Number.isFinite(age) && age >= -60_000);
  const value = Number(row.value);
  sourceCheck(Math.abs(value) <= 1e7);
  if (age > 3 * 3_600_000) refuse('STALE_WATER_MEASUREMENT', 'The sensor observation is older than three hours.', 503);
  return answer({ sensor: id, metric: label, value, unit, observed_at: new Date(row.time).toISOString() },
    { scope: 'USGS instantaneous observation, with provisional status disclosed where applicable.' }, [source],
    { approval_status: row.approval_status, qualifier: row.qualifier, time_series_id: row.time_series_id });
}

const places = new Map([
  ['charing cross', '-0.1276,51.5072'], ['buckingham palace', '-0.1416,51.5011'],
  ['westminster abbey', '-0.1273,51.4994'], ['tower of london', '-0.0759,51.5081'],
  ['st paul cathedral', '-0.0984,51.5138']
]);
const durations = new Map([
  ['charing cross|buckingham palace', 279.3], ['buckingham palace|charing cross', 207.1],
  ['westminster abbey|tower of london', 833.1], ['tower of london|westminster abbey', 770],
  ['tower of london|st paul cathedral', 409.7], ['st paul cathedral|tower of london', 372.1]
]);

function eta({ origin, destination }, { answer }) {
  const from = inputText(origin, 'origin landmark').toLowerCase(), to = inputText(destination, 'destination landmark').toLowerCase();
  const duration = durations.get(from + '|' + to);
  if (duration === undefined) refuse('UNSUPPORTED_LANDMARK_ROUTE', 'Use one of the pinned London routes in the endpoint description.');
  return answer({ duration },
    { scope: 'Static driving baseline from a pinned 16 November 2026 OSRM route. Excludes current traffic and closures.' },
    [{ source_url: 'https://routing.openstreetmap.de/routed-car/route/v1/driving/' + places.get(from) + ';' + places.get(to) + '?overview=false',
      fetched_at: '2026-11-16T18:12:27.077Z', attribution: '© OpenStreetMap contributors', correction_url: 'https://www.openstreetmap.org/fixthemap' }]);
}

function returns({ retailer }, { answer, now }) {
  const label = inputText(retailer, 'retailer and policy').toLowerCase();
  if (!['apple us standard', 'apple us standard online'].includes(label)) refuse('UNSUPPORTED_RETURN_POLICY', 'Use Apple US standard for the standard online policy.');
  const url = 'https://www.apple.com/shop/help/returns_refund';
  const observed = '2026-11-16T18:27:09.442Z';
  const age = now() - Date.parse(observed);
  if (age < 0 || age > 30 * 86_400_000) refuse('STALE_RETURN_POLICY', 'The cited policy snapshot needs a fresh source check.', 503);
  return answer({ retailer: 'Apple US online', return_window_days: 14, verified: true, sources: [url],
    conditions: ['Measured from receipt under the standard policy.', 'Only direct Apple purchases are eligible.', 'Holiday windows and item-specific exceptions may apply.'] },
  { scope: 'Apple US standard online policy as published on 16 November 2026.' },
  [{ source_url: url, fetched_at: observed, payload_sha256: 'efec805dd89ff1061fc733ed485e7d3d4f5cd838033ed53c6091b71b548153fa' }]);
}

async function holders({ token, chain }, { read, answer }) {
  const requested = inputText(token, 'token').toLowerCase();
  const network = inputText(chain, 'chain').toLowerCase();
  const ethereum = ['ethereum', 'eip155:1'].includes(network);
  const base = ['base', 'eip155:8453'].includes(network);
  const id = requested === 'usdc' && (base || ethereum) ? USDC_CONTRACTS[base ? 'base' : 'ethereum'] :
    requested === 'usdt' && ethereum ? ETHEREUM_USDT : requested;
  if (base && /^0x[a-f0-9]{40}$/.test(id)) {
    let record, source;
    try {
      const page = await read('https://base.blockscout.com/token/' + id, { format: 'html', limit: 524288 });
      const embedded = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(page.data)?.[1];
      let props;
      try { props = JSON.parse(embedded).props.pageProps; } catch { sourceCheck(false); }
      sourceCheck(props?.query?.hash?.toLowerCase() === id);
      record = props.apiData;
      source = page.source;
    } catch (error) {
      if (error.code !== 'SOURCE_UNAVAILABLE') throw error;
      const api = await read('https://base.blockscout.com/api/v2/tokens/' + id, { limit: 32768 });
      record = api.data;
      source = api.source;
    }
    sourceCheck(record?.address_hash?.toLowerCase() === id && record.type === 'ERC-20' &&
      typeof record.symbol === 'string' && /^[A-Za-z0-9_.+-]{1,32}$/.test(record.symbol) &&
      typeof record.holders_count === 'string' && /^(0|[1-9]\d{0,10})$/.test(record.holders_count) &&
      Number(record.holders_count) <= 1e10);
    return answer({ token: id, chain: 'base', holders_count: Number(record.holders_count), token_symbol: record.symbol },
      { scope: 'Base Blockscout indexed holder count and symbol for this contract. No pinned block height.' }, [source]);
  }
  if (!ethereum || !/^0x[a-f0-9]{40}$/.test(id)) {
    refuse('UNSUPPORTED_TOKEN_SCOPE', 'Supply an Ethereum mainnet ERC-20 contract address.');
  }
  let result;
  try {
    result = await read('https://eth.blockscout.com/api/v2/tokens/' + id, { limit: 32768, retryTransient: false });
  } catch (error) {
    if (error.code !== 'SOURCE_UNAVAILABLE') throw error;
    try {
      const page = await read('https://eth.blockscout.com/token/' + id, { format: 'html', limit: 262144 });
      const embedded = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(page.data)?.[1];
      let props;
      try { props = JSON.parse(embedded).props?.pageProps; } catch { sourceCheck(false); }
      sourceCheck(props?.query?.hash?.toLowerCase() === id);
      result = { data: props.apiData, source: page.source };
    } catch (pageError) {
      if (pageError.code !== 'SOURCE_UNAVAILABLE') throw pageError;
      const url = 'https://etherscan.io/token/' + id;
      const page = await read(url, { format: 'html', limit: 786432 });
      const symbol = /<meta property="og:title" content="[^"<>]+?\(([A-Za-z0-9_.-]{1,32})\) \| ERC-20 \| Address:/.exec(page.data)?.[1];
      const count = /<h4\b[^>]*>\s*Holders\s*<\/h4>\s*<div\b[^>]*>\s*<div\b[^>]*>\s*([0-9,]+)\s*</i.exec(page.data)?.[1];
      sourceCheck(page.data.toLowerCase().includes(`<meta property="og:url" content="${url}"`) && symbol &&
        /^(?:0|[1-9]\d{0,2}(?:,\d{3})*|[1-9]\d{0,10})$/.test(count ?? ''));
      result = { data: { address_hash: id, type: 'ERC-20', symbol, holders_count: count.replaceAll(',', '') }, source: page.source };
    }
  }
  const { data, source } = result;
  sourceCheck(data?.address_hash?.toLowerCase() === id && data.type === 'ERC-20' && typeof data.symbol === 'string' && data.symbol.trim() &&
    typeof data.holders_count === 'string' && /^(0|[1-9]\d{0,10})$/.test(data.holders_count));
  const count = Number(data.holders_count);
  sourceCheck(count <= 1e10);
  return answer({ token: id, chain: 'ethereum', holders_count: count, token_symbol: data.symbol },
    { scope: 'The cited explorer’s indexed holder count for one Ethereum ERC-20 contract. The response has no pinned height.' }, [source]);
}

export const publicDataEndpoints = [
  demandRoute('GAME_RESULT_GENERAL', 'nhl-game-result', [3, 3], 'Get a finalized NHL score by exact game ID.',
    [parameter('game', 'Use NHL 2023030417.')], { winner: null, home_team: null, away_team: null, home_score: 'points', away_score: 'points', date: null }, game),
  demandRoute('EVENT_OUTCOME_RESOLUTION_GENERAL', 'nhl-winner-condition', [4, 4], 'Resolve a binary winner condition for a finalized NHL game.',
    [parameter('event', 'NHL 2023030417 winner FLA')], { event: null, outcome: null, resolved_yes: null, winner: null, resolved_at: null, sources: null }, eventOutcome),
  demandRoute('TRAVEL_DISRUPTION_GENERAL', 'mbta-disruption', [4, 4], 'Check active MBTA subway service alerts on a named rail line.',
    [parameter('route_or_flight', 'Use MBTA Red, Orange, Blue, Green-B/C/D/E, or Mattapan.')],
    { route_or_flight: null, disrupted: null, status: null, reason: null }, travel, ['delay_minutes']),
  demandRoute('SENSOR_TELEMETRY_VERIFY_GENERAL', 'usgs-water-observation', [3, 3], 'Get the latest published USGS instantaneous water observation.',
    [parameter('sensor', 'Use USGS-01646500.'), parameter('metric', 'Use discharge or gage height.')],
    { sensor: null, metric: null, value: "the sensor's unit", unit: null, observed_at: null }, telemetry),
  demandRoute('ROUTE_ETA_GENERAL', 'london-driving-baseline', [3, 3],
    'Static road-time baseline for Charing Cross and Buckingham Palace, Westminster Abbey and Tower of London, or Tower of London and St Paul Cathedral, in either direction.',
    [parameter('origin', 'Supported London landmark.'), parameter('destination', 'Supported London landmark.')], { duration: 'seconds' }, eta),
  demandRoute('RETURN_POLICY_VERIFY_GENERAL', 'apple-standard-returns', [3, 3], 'Read Apple’s standard US online return window from the 16 November 2026 policy snapshot.',
    [parameter('retailer', 'Use Apple US standard.')], { retailer: null, return_window_days: 'days', conditions: null, verified: null, sources: null }, returns),
  demandRoute('TOKEN_HOLDER_COUNT_GENERAL', 'ethereum-token-holders', [3, 3], 'Get the indexed holder count for an explicit Ethereum ERC-20 contract.',
    [parameter('token', 'Ethereum ERC-20 contract address.'), parameter('chain', 'Use ethereum.')],
    { token: null, chain: null, holders_count: 'addresses', token_symbol: null }, holders)
];
