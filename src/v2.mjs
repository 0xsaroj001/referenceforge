import { createMiner } from './miner.mjs';
import { createOnchainMiner, decodeErc20Transfer } from './onchain/verify.mjs';
import { createWeather } from './weather.mjs';
import { decimal, formatRatio } from './decimal.mjs';
import { ServiceError } from './errors.mjs';
import { failureResponse } from './responses.mjs';
import { boundedText } from './onchain/rpc.mjs';
import { address, hash, isEnsName, networkName, NETWORKS, pinnedWalletToken, resolveWalletToken } from './onchain/input.mjs';

export const V2_INTENTS = Object.freeze(['MACRO_ECONOMIC_INDICATOR_GENERAL', 'ONCHAIN_TX_LOOKUP_GENERAL', 'WALLET_BALANCE_CHECK_GENERAL', 'WEATHER_CHECK_TEMPERATURE', 'WEATHER_FORECAST_GENERAL']);
export const V2_PATHS = Object.freeze(['/v2/macro', '/v2/tx', '/v2/wallet', '/v2/weather/current', '/v2/weather/forecast']);
const fields = [['indicator', 'country', 'year'], ['chain', 'tx_hash'], ['chain', 'address', 'token'], ['location'], ['location', 'window_hours']];
// Request and response versions from the 4 November 2026 contract capture.
const versions = [[1, 1], [1, 1], [1, 1], [3, 1], [3, 3]];
const currentCoreVersions = [[5, 5], [4, 4], [5, 5]];
const fail = (code, message, status = 422) => { throw new ServiceError(code, message, status); };
const insist = (ok, message) => { if (!ok) fail('INVALID_SOURCE_RESULT', message, 502); };
function validParameter(value, maxLength = 256) {
  if (typeof value === 'string') return value.length <= maxLength && value.isWellFormed();
  return typeof value === 'number' && Number.isFinite(value);
}
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const stamp = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
function exactNumber(value, min, max, places) {
  insist(['string', 'number'].includes(typeof value), 'Source number is missing.');
  if (places !== undefined) {
    let raw;
    try { raw = decimal(value); } catch { fail('INVALID_SOURCE_RESULT', 'Source number is not a supported finite decimal.', 502); }
    if (raw.n < BigInt(min) * raw.d || raw.n > BigInt(max) * raw.d) fail('CANONICAL_RANGE_REFUSAL', 'Source number is outside the concrete intent range.');
    value = formatRatio(raw.n, raw.d, places);
  }
  let original, converted;
  const number = Number(value);
  try { original = decimal(value); converted = decimal(String(number)); } catch { fail('INVALID_SOURCE_RESULT', 'Source number is not a supported finite decimal.', 502); }
  if (!Number.isFinite(number) || number < min || number > max) fail('CANONICAL_RANGE_REFUSAL', 'Source number is outside the concrete intent range.');
  if (original.n * converted.d !== converted.n * original.d) fail('NUMERIC_PRECISION_REFUSAL', 'Canonical JSON number would lose exact source decimal precision.');
  return number;
}
function integer(value, min, max, name) {
  if (!['string', 'number'].includes(typeof value) || !/^(0|[1-9][0-9]*)$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) fail('INVALID_PARAMETER', `${name} must be an integer from ${min} through ${max}.`);
  return Number(value);
}
function text(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) fail('INVALID_PARAMETER', `${name} must be a nonempty bounded string.`);
  return value;
}
function coordinates(value) {
  const location = text(value, 'location');
  const m = /^\s*(-?(?:\d+(?:\.\d{1,4})?|\.\d{1,4}))\s*,\s*(-?(?:\d+(?:\.\d{1,4})?|\.\d{1,4}))\s*$/.exec(location);
  if (!m || Number(m[1]) < -90 || Number(m[1]) > 90 || Number(m[2]) < -180 || Number(m[2]) > 180) fail('UNSUPPORTED_LOCATION', 'Supply explicit latitude,longitude decimal degrees with at most four decimals; city names are not geocoded.');
  return { lat: Number(m[1]), lon: Number(m[2]) };
}
function provenance(source) {
  insist(source && typeof source.source_url === 'string' && source.source_url.startsWith('https://') && stamp(source.fetched_at) && digest(source.payload_sha256), 'Source attribution or payload digest is missing.');
}
function weatherResult(result, intent) {
  insist(result?.status === 'ok' && result.intent === intent && result.verified_answer === true && result.fallback === false && Array.isArray(result.sources) && result.sources.length >= 2, 'Weather source did not produce an attributed answer.');
  result.sources.forEach(provenance);
}
function chainResult(result, intent, chain, chainId) {
  insist(result?.status === 'ok' && result.intent === intent && result.network === chain && result.chain_id === chainId.toString() && result.verification?.method === 'two_operator_exact_agreement' && result.verification.cryptographic_state_proof === false && result.verification.sources?.length === 2, 'RPC result lacks the expected chain or independent source evidence.');
  for (const source of result.verification.sources) insist(typeof source.operator === 'string' && source.batches?.length > 0 && source.batches.every(b => digest(b.response_sha256)), 'RPC response digests are missing.');
}
function weiUnits(raw) {
  insist(typeof raw === 'string' && /^(0|[1-9][0-9]*)$/.test(raw), 'Transaction value is not an exact unsigned wei amount.');
  const padded = raw.padStart(19, '0');
  return padded.slice(0, -18) + '.' + padded.slice(-18);
}
function bodyObject(raw) {
  const body = JSON.parse(raw);
  if (!body || Array.isArray(body) || typeof body !== 'object') fail('INVALID_BODY', 'Expected one flat JSON object.');
  // JSON.parse alone silently keeps the last duplicate key. Inspect top-level
  // JSON string tokens after syntax validation, including escaped field names.
  let depth = 0;
  const keys = new Set();
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '"') {
      const start = i++;
      for (; i < raw.length; i++) { if (raw[i] === '\\') i++; else if (raw[i] === '"') break; }
      let next = i + 1; while (/\s/.test(raw[next] ?? '') && next < raw.length) next++;
      if (depth === 1 && raw[next] === ':') {
        const key = JSON.parse(raw.slice(start, i + 1));
        if (keys.has(key)) fail('DUPLICATE_PARAMETER', 'Duplicate JSON parameter.');
        keys.add(key);
      }
    } else if (raw[i] === '{' || raw[i] === '[') depth++;
    else if (raw[i] === '}' || raw[i] === ']') depth--;
  }
  return body;
}

// Compatibility output preserves our original evidence. Anjoman node shaping,
// field statuses, admission and scoring are separate operations, not claimed here.
export function createV2Handler({ numeric = createMiner(), onchainNetworks = NETWORKS, onchain = createOnchainMiner({ networks: onchainNetworks }), weatherMiner = createWeather(), locationResolver, missionExpansion, ai, sanctionsStore, gasNetworks, walletResponseDecimals, roundCanonicalAmounts = false, forecastContractV4 = false, weatherForecastMaxHours = 48, useCurrentCoreContracts = false, contractsByPath, maxConcurrent = 8, onDiagnostic = () => {} } = {}) {
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 64) throw new TypeError('maxConcurrent must be 1..64');
  let active = 0;
  const canonicalPlaces = roundCanonicalAmounts ? 6 : undefined;
  return async request => {
    let admitted = false;
    const started = performance.now(), requestId = crypto.randomUUID();
    const url = new URL(request.url);
    const index = V2_PATHS.indexOf(url.pathname);
    const mission = missionExpansion?.endpoints.find(endpoint => endpoint.path === url.pathname);
    const intent = V2_INTENTS[index] ?? mission?.intent;
    const contract = contractsByPath?.get(url.pathname);
    const [requestVersion, responseVersion] = index === 4 && forecastContractV4 ? [4, 4] :
      (useCurrentCoreContracts ? currentCoreVersions[index] : undefined) ?? versions[index] ?? mission?.versions ?? [];
    const diagnostic = {
      diagnostic_version: 1, request_id: requestId,
      endpoint: intent ? url.pathname : 'unknown', intent: intent ?? null,
      method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(request.method) ? request.method : 'OTHER',
      stage: 'validation'
    };
    const send = (status, body) => {
      diagnostic.http_status = status;
      diagnostic.error_code = body.error?.code ?? null;
      diagnostic.request_schema_version = body.request_schema_version ?? null;
      diagnostic.response_format_version = body.response_format_version ?? null;
      return Response.json(body, { status, headers: {
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'x-referenceforge-request-id': requestId,
        ...(status === 405 ? { allow: 'GET, POST' } : {}),
        ...(diagnostic.error_code === 'CAPACITY_LIMIT' ? { 'retry-after': '1' } : {})
      } });
    };
    try {
      if (!intent) fail('NOT_FOUND', 'Unknown V2 endpoint.', 404);
      if (!['GET', 'POST'].includes(request.method)) fail('METHOD_NOT_ALLOWED', 'Use GET or POST JSON.', 405);
      if (active >= maxConcurrent) fail('CAPACITY_LIMIT', 'V2 handler concurrency limit reached.', 503);
      active++; admitted = true;
      if (url.search.length > 32_768) fail('QUERY_TOO_LARGE', 'The encoded query exceeds 32 KiB.', 414);
      // URLSearchParams silently substitutes malformed UTF-8 and preserves invalid escapes.
      // Validate the original encoding before parsing, especially for signed text and URLs.
      try { decodeURIComponent(url.search); }
      catch { fail('INVALID_QUERY_ENCODING', 'Query parameters must use valid UTF-8 and percent encoding.', 400); }
      const maxLength = key => mission?.params.find(param => param.name === key)?.maxLength;
      const p = Object.create(null);
      for (const [key, value] of url.searchParams) {
        if (Object.hasOwn(p, key)) fail('DUPLICATE_PARAMETER', 'Duplicate query parameter.');
        p[key] = value;
      }
      if (request.method === 'POST') {
        if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) fail('UNSUPPORTED_MEDIA_TYPE', 'POST requires application/json.', 415);
        let body;
        const bodyDeadline = AbortSignal.any([request.signal, AbortSignal.timeout(3000)]);
        try { body = bodyObject(await boundedText(request, 4096, bodyDeadline)); }
        catch (error) {
          if (error instanceof ServiceError) throw error;
          if (bodyDeadline.aborted) fail('BODY_READ_TIMEOUT', 'The request body did not arrive within the time limit.', 408);
          fail('INVALID_BODY', 'Expected a JSON object no larger than 4096 bytes.');
        }
        for (const [key, value] of Object.entries(body)) {
          if (Object.hasOwn(p, key) && validParameter(value, maxLength(key)) && String(p[key]) !== String(value)) fail('CONFLICTING_PARAMETER', 'Query and body parameters disagree.');
          p[key] = value;
        }
      }
      const allowed = fields[index] ?? mission.params.map(param => param.name);
      if (Object.keys(p).some(k => !allowed.includes(k))) fail('UNSUPPORTED_PARAMETER', 'Use only the concrete intent canonical parameters.');
      if (Object.entries(p).some(([key, value]) => !validParameter(value, maxLength(key)))) fail('INVALID_PARAMETER', 'Parameters must be bounded well-formed strings or finite numbers.');
      const missing = contract?.requiredInputs.find(name => !Object.hasOwn(p, name) || (typeof p[name] === 'string' && !p[name].trim()));
      if (missing) fail('MISSING_PARAMETER', `Supply the required parameter ${missing}.`);
      let result, answer, policy;
      if (mission) {
        ({ result, answer, policy } = await missionExpansion.handlers[mission.path](p, {
          signal: request.signal, ai, sanctionsStore, gasNetworks, locationResolver,
          startSource: () => { diagnostic.stage = 'source'; }
        }));
      } else if (index === 0) {
        if (p.indicator !== 'unemployment rate') fail('UNSUPPORTED_INDICATOR', 'This concrete intent supports indicator exactly unemployment rate.');
        const country = text(p.country, 'country');
        const year = useCurrentCoreContracts && p.year === undefined ? 'latest' : integer(p.year, 1960, 2100, 'year');
        if (!/^[A-Za-z]{2,3}$/.test(country)) fail('UNSUPPORTED_COUNTRY', 'Supply an explicit ISO two- or three-letter country code.');
        diagnostic.stage = 'source';
        result = await numeric.macro({ indicator: 'unemployment', country, year });
        diagnostic.stage = 'verification';
        insist(result?.status === 'ok' && result.intent === 'MACRO_ECONOMIC_INDICATOR' && result.fallback === false && result.indicator_id === 'SL.UEM.TOTL.ZS' &&
          (year === 'latest' ? Number.isInteger(result.observation_year) : result.observation_year === year) && result.country === country.toUpperCase(), 'Annual unemployment source identity or requested period differs.');
        provenance(result.source);
        answer = { rate_pct: exactNumber(result.value, 0, 100, canonicalPlaces) };
        if (roundCanonicalAmounts) policy = { rate_pct: 'Rounded to six decimal places, half up. Evidence preserves the source percentage.' };
      } else if (index === 1 || index === 2) {
        const chain = networkName(text(p.chain, 'chain'), onchainNetworks);
        const { chainId } = onchainNetworks[chain];
        if (index === 1) {
          const tx_hash = hash(p.tx_hash);
          diagnostic.stage = 'source';
          result = await onchain.lookup({ chain, tx_hash }, { signal: request.signal });
          diagnostic.stage = 'verification';
          diagnostic.transaction_state = ['mined_success', 'reverted', 'pending', 'unknown'].includes(result?.state) ? result.state : 'invalid';
          chainResult(result, 'ONCHAIN_TX_LOOKUP', chain, chainId);
          if (!result.verified_answer || !['mined_success', 'reverted'].includes(result.state)) {
            if (!useCurrentCoreContracts || !['pending', 'unknown'].includes(result.state)) {
              fail('UNSCORED_TRANSACTION_STATE', 'Pending or unknown transaction cannot supply the mandatory scored mined block number.');
            }
            insist(result.tx_hash === tx_hash && result.receipt === null &&
              (result.state === 'pending' ? result.transaction?.hash === tx_hash && result.transaction.block_number === null : result.transaction === null),
              'RPC evidence does not establish the observed lookup status.');
            answer = { tx_hash, status: result.state === 'pending' ? 'pending' : 'not_found' };
            policy = { status: result.summary };
          } else {
            insist(result.transaction?.hash === tx_hash && result.receipt?.tx_hash === tx_hash && result.transaction.block_number === result.receipt.block_number && ['0', '1'].includes(result.receipt.status), 'Transaction and receipt identity differ.');
            insist((result.state === 'reverted') === (result.receipt.status === '0'), 'Transaction execution state conflicts with receipt.');
            const createdContract = useCurrentCoreContracts && result.state === 'mined_success' ? result.receipt.contract_address : undefined;
            const recipient = result.transaction.to ?? createdContract;
            if (!recipient) fail('UNSUPPORTED_TRANSACTION_KIND', 'This transaction has no verified recipient or created contract.');
            const transferredWei = result.state === 'reverted' ? '0' : result.transaction.value_wei;
            answer = { tx_hash, status: result.state === 'reverted' ? 'reverted' : 'confirmed', from: address(result.transaction.from), to: address(recipient), block_number: exactNumber(result.receipt.block_number, 0, 1e12), value_eth: exactNumber(weiUnits(transferredWei), 0, 1e12, canonicalPlaces) };
            policy = { value_eth: 'Top-level native ETH actually transferred by this transaction; zero on reverted execution. Excludes internal transfers and gas fees.', confirmed: chain === 'ethereum' ? 'Canonical Ethereum block inclusion agreed by two RPC operators. Consensus finality is outside this check.' : 'Canonical L2 block inclusion agreed by two RPC operators; not Ethereum L1 finality.' };
            if (createdContract) policy.to = 'Contract address from both successful receipts, checked against the sender and nonce.';
            if (roundCanonicalAmounts) {
              policy.value_eth += ' Rounded to six decimal places, half up. Evidence preserves exact transferred wei.';
              result = { ...result, transferred_value_wei: transferredWei,
                erc20_transfer_events: result.receipt.logs.map(decodeErc20Transfer).filter(Boolean) };
              policy.erc20_transfer_events = 'Decoded Transfer logs from the agreed receipt. Amounts are in token base units. Event records do not attest token legitimacy or net balance changes.';
            }
          }
        } else {
          const named = chain === 'ethereum' && isEnsName(p.address);
          const wallet = named ? p.address : address(p.address);
          const requestedToken = useCurrentCoreContracts && typeof p.token === 'string' ? p.token.trim() : p.token;
          const nativeSymbol = useCurrentCoreContracts && typeof requestedToken === 'string' && requestedToken.toUpperCase() === 'ETH';
          let token;
          if (requestedToken !== undefined && requestedToken !== '' && !nativeSymbol) {
            if (!useCurrentCoreContracts) {
              address(requestedToken, 'token');
              fail('UNSUPPORTED_TOKEN_METADATA', 'This route supports native ETH balances only.');
            }
            token = resolveWalletToken(text(requestedToken, 'token'), chain);
          }
          diagnostic.stage = 'source';
          result = await onchain.wallet({ chain, address: wallet, ...(token ? { token } : {}) }, { signal: request.signal, readTokenSymbol: Boolean(token) });
          diagnostic.stage = 'verification';
          chainResult(result, 'WALLET_BALANCE_CHECK', chain, chainId);
          const correctWallet = named ? result.name_resolution?.input === wallet && result.name_resolution.address === result.address &&
            result.name_resolution.block_hash === result.block?.hash : result.address === wallet;
          const pin = pinnedWalletToken(chain, token);
          const unitsMatch = token ? result.token === token && typeof result.token_symbol === 'string' &&
            (!pin || (result.token_symbol === pin.symbol && result.token_decimals === pin.decimals)) :
            result.token === null && result.token_decimals === '18';
          insist(result.verified_answer === true && correctWallet && unitsMatch && stamp(result.observed_at), 'Wallet result identity or units differ.');
          let balance = result.balance;
          if (walletResponseDecimals !== undefined) {
            const raw = decimal(balance);
            insist(raw.n >= 0n && raw.n <= 1_000_000_000_000_000n * raw.d, 'Wallet balance is outside the concrete Intent range.');
            balance = formatRatio(raw.n, raw.d, walletResponseDecimals);
          }
          answer = { address: address(result.address), chain: result.network, balance: exactNumber(balance, 0, 1e15), token_symbol: token ? result.token_symbol : 'ETH', as_of: result.observed_at };
          policy = { balance: walletResponseDecimals === undefined ? 'Exact whole units at the disclosed fresh common head minus two blocks; no decimal rounding.' :
            'Whole units at the disclosed block rounded to ' + walletResponseDecimals + ' decimals. Evidence preserves the exact balance.',
            as_of: 'Retrieval timestamp; the original evidence also contains the block timestamp and hash.',
            ...(token ? { token_symbol: pin
              ? 'Symbol and decimals match the pinned token contract at the verified block.'
              : 'The supplied contract reported this symbol at the verified block. The chain and contract address identify the token.' } : {}) };
        }
      } else {
        let location, resolvedPlace;
        try { location = coordinates(p.location); }
        catch(error) {
          // Coordinate typos/range failures keep their existing refusal. Named
          // places require an explicitly configured, pinned offline resolver.
          if(!locationResolver||error.code!=='UNSUPPORTED_LOCATION'||/^\s*[-+\d.]+\s*,\s*[-+\d.]+\s*$/.test(p.location??''))throw error;
          try { resolvedPlace=locationResolver(p.location);location={lat:resolvedPlace.latitude,lon:resolvedPlace.longitude}; }
          catch(error) { fail(error.code??'UNSUPPORTED_LOCATION','Provide an exact US Census place name and state to resolve the location.'); }
        }
        if (index === 3) {
          diagnostic.stage = 'source';
          result = await weatherMiner.current({ ...location, metric: 'temperature' }, { signal: request.signal });
          diagnostic.stage = 'verification';
          weatherResult(result, 'WEATHER_CHECK');
          answer = { temperature_c: exactNumber(result.metrics?.temperature, -90, 60) };
          policy = { coverage: 'NWS-covered US land coordinates; recent station measurement within 50 km, not a measurement at the exact point.' };
        } else {
          const hours = integer(p.window_hours ?? (forecastContractV4 ? 24 : undefined), 1, 240, 'window_hours');
          if (hours > weatherForecastMaxHours) fail('UNSUPPORTED_WINDOW', `This provider supports complete future hourly windows of 1..${weatherForecastMaxHours} hours; longer requests are not truncated.`);
          diagnostic.stage = 'source';
          result = await weatherMiner.forecast({ ...location, hours }, { signal: request.signal });
          diagnostic.stage = 'verification';
          weatherResult(result, 'WEATHER_FORECAST');
          insist(result.window?.hours === hours && result.hourly?.length === hours && stamp(result.window.start_time) && stamp(result.window.end_time), 'Weather source window differs from requested hours.');
          if (result.metrics?.precipitation_probability_max === null) fail('INCOMPLETE_PRECIPITATION', 'Cannot provide complete-window probability when one or more hourly probabilities are unavailable.');
          const condition = [...new Set(result.hourly.map(h => h.conditions))].join('; ');
          insist(condition.length > 0 && condition.length <= 4096 && result.hourly.every(h => typeof h.conditions === 'string' && h.conditions.length > 0), 'Weather conditions are missing or exceed bounds.');
          answer = { location: `${location.lat},${location.lon}`, when: `${result.window.start_time}/${result.window.end_time}`, temp_max_c: exactNumber(result.metrics.temperature_max, -90, 60), temp_min_c: exactNumber(result.metrics.temperature_min, -90, 60), precipitation_probability_pct: exactNumber(result.metrics.precipitation_probability_max, 0, 100), condition };
          insist(answer.temp_min_c <= answer.temp_max_c, 'Forecast minimum exceeds maximum.');
          policy = { coverage: `NWS-covered US land coordinates, complete 1..${weatherForecastMaxHours} future hourly windows when published by NWS.`, precipitation_probability_pct: 'Maximum of source hourly probabilities, not probability of any precipitation over the full window.', temperature: 'Uses existing service Celsius normalization to three decimals; native evidence retains hourly values and source payload digests.' };
        }
        if(resolvedPlace)policy.location_resolution=resolvedPlace;
      }
      if (contract) {
        diagnostic.stage = 'verification';
        insist(result?.status === 'ok' && result.fallback !== true, 'Mapped answers require a successful source or verification result.');
        const stateOnly = index === 1 && ['pending', 'not_found'].includes(answer?.status);
        const outputFields = stateOnly ? contract.outputFields.filter(name => name === 'tx_hash' || name === 'status') : contract.outputFields;
        insist(answer && outputFields.every(name => Object.hasOwn(answer, name) &&
          answer[name] != null && (typeof answer[name] !== 'number' || Number.isFinite(answer[name]))),
        'A mapped output field is missing or cannot be represented in JSON.');
      }
      diagnostic.stage = 'response';
      diagnostic.canonical_fields = Object.keys(answer);
      return send(200, { provider_status: 'ok', intent, request_schema_version: requestVersion, response_format_version: responseVersion,
        ...answer, ...(policy ? { interpretation: policy } : {}), ...(Object.hasOwn(answer, 'evidence') ? { source_evidence: result } : { evidence: result }) });
    } catch (error) { const failure = failureResponse(error); return send(failure.status, failure.body); }
    finally {
      if (admitted) active--;
      diagnostic.elapsed_ms = Math.max(0, Math.round(performance.now() - started));
      // A diagnostic sink receives only bounded metadata. Its
      // failure cannot change fulfillment or retain the request's admission.
      try { await onDiagnostic(diagnostic); } catch {}
    }
  };
}
