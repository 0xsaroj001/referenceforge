import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { createV2Worker } from '../deploy/v2-worker.mjs';
import { createMissionExpansion } from '../src/mission-expansion.mjs';
import { ARBITRUM_ONE, ETHEREUM_MAINNET, NETWORKS } from '../src/onchain/input.mjs';

const now = Date.parse('2026-11-06T09:00:00Z');
const date = '2024-06-12';
const history = '/v2/weather/history?location=Miami%2C%20FL&date=' + date;
const gas = '/v2/gas-price?chain=base';
const req = path => new Request('https://test.example' + path);

function fixture({ weather = {}, cf6 = {}, rpc = {}, missing = false, stationFile, compressedFile, ethereum = false, market } = {}) {
  const calls = [];
  const gasNetworks = ethereum ? { ...NETWORKS, ethereum: ETHEREUM_MAINNET } : NETWORKS;
  const expansion = createMissionExpansion({ gasNetworks, now: () => now, fetchImpl: async (url, options) => {
    const { hostname, pathname, searchParams } = new URL(url);
    calls.push(hostname);
    if (hostname === 'www.ncei.noaa.gov') {
      if (pathname.endsWith('.dly')) return new Response(stationFile);
      if (pathname.endsWith('.csv.gz')) return compressedFile ? new Response(compressedFile) : new Response(null, { status: 404 });
      if (stationFile !== undefined && !missing) return new Response(null, { status: 503 });
      assert.equal(searchParams.get('stations'), 'USW00012839');
      assert.equal(searchParams.get('startDate'), date);
      assert.equal(searchParams.get('endDate'), date);
      return Response.json(missing ? [] : [{
        DATE: date, STATION: 'USW00012839', TMAX: '28.9', TMIN: '23.3', PRCP: '158.8',
        TMAX_ATTRIBUTES: ',,W', TMIN_ATTRIBUTES: ',,W', PRCP_ATTRIBUTES: ',,W,2400', ...weather
      }]);
    }
    if (hostname === 'mesonet.agron.iastate.edu') {
      assert.equal(searchParams.get('station'), 'KMIA');
      return Response.json({ results: [{
        valid: date, station: 'KMIA', product: '202407011030-KMFL-CXUS52-CF6MIA',
        high: 84, low: 74, precip: 6.25, wxcodes: '13', ...cf6
      }] });
    }
    if (hostname === 'api.coinbase.com') return market === 'unavailable' ? new Response(null, { status: 503 }) :
      Response.json({ data: { base: 'ETH', currency: 'USD', amount: '2500.123456' } });
    if (hostname === 'api.kraken.com') return Response.json({ error: [], result: { trades: [{ symbol: 'ETH/USD', quote_asset: 'USD',
      price: market === 'divergent' ? '2700.00' : '2499.00', trade_ts: new Date(now - (market === 'stale' ? 180_000 : 5000)).toISOString() }] } });
    const values = {
      eth_chainId: ethereum ? '0x1' : '0x2105', eth_gasPrice: ethereum ? '0x3b9aca00' : '0x5b8d80',
      eth_getBlockByNumber: { number: '0x200', timestamp: '0x' + (now / 1000 - 2).toString(16) },
      ...(hostname === 'base-rpc.publicnode.com' ? rpc : {})
    };
    return Response.json(JSON.parse(options.body).map(call => ({ jsonrpc: '2.0', id: call.id, result: values[call.method] })));
  } });
  const worker = createV2Worker({ missionExpansion: expansion, onDiagnostic() {} });
  return { worker, calls };
}

test('mission routes are opt-in and use the normal Worker entry point', async () => {
  const disabled = createV2Worker({ onDiagnostic() {} });
  assert.equal((await disabled.fetch(req(history))).status, 404);
  const { worker, calls } = fixture();
  const health = await (await worker.fetch(req('/health'))).json();
  assert.equal(health.supported_intents.length, 5);
  assert.deepEqual(health.local_candidate_intents, ['WEATHER_FORECAST_VERIFY_GENERAL', 'GAS_PRICE_GENERAL']);
  const response = await worker.fetch(req(history));
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('x-referenceforge-request-id'));
  const body = await response.json();
  assert.deepEqual([body.request_schema_version, body.response_format_version], [3, 3]);
  assert.deepEqual([body.temp_max_c, body.temp_min_c, body.precipitation_mm], [28.9, 23.3, 158.8]);
  assert.equal(body.evidence.cf6_station, 'KMIA');
  assert.equal(body.evidence.sources.length, 2);
  assert.equal(calls.length, 2);
});

test('Ethereum gas adds an exact USD conversion only with corroborated recent prices', async () => {
  const request = () => req('/v2/gas-price?chain=ethereum');
  const valid = await fixture({ ethereum: true }).worker.fetch(request());
  assert.equal(valid.status, 200);
  const body = await valid.json();
  assert.equal(body.gas_price_gwei, 1);
  assert.equal(body.transfer_fee_usd, 0.052503);
  assert.equal(body.evidence.execution_fee_wei_21000, '21000000000000');
  assert.equal(body.evidence.usd_estimate.eth_usd, '2500.123456');
  assert.equal(body.evidence.usd_estimate.sources.length, 2);

  for (const [market, code] of [['unavailable', 'SOURCE_UNAVAILABLE'], ['stale', 'STALE_MARKET_DATA'], ['divergent', 'MARKET_SOURCE_DISAGREEMENT']]) {
    const response = await fixture({ ethereum: true, market }).worker.fetch(request());
    assert.equal(response.status, 200);
    const quote = await response.json();
    assert.equal(quote.gas_price_gwei, 1);
    assert.equal(quote.transfer_fee_usd, undefined);
    assert.equal(quote.evidence.usd_estimate.unavailable_reason, code);
  }
});

test('NOAA access outage still requires complete unflagged station records and CF6 agreement', async () => {
  const row = (element, value, flags = '  W') =>
    'USW00012839202406' + element + '     '.padEnd(88, ' ') + String(value).padStart(5) + flags + ' '.repeat(152);
  const rows = [row('TMAX', 289), row('TMIN', 233), row('PRCP', 1588)];
  const result = await fixture({ stationFile: rows.join('\r\n') }).worker.fetch(req(history));
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.precipitation_mm, 158.8);
  assert.match(body.evidence.sources[0].source_url, /USW00012839\.dly$/);

  const emptySummary = await fixture({ missing: true, stationFile: rows.join('\n') }).worker.fetch(req(history));
  assert.equal(emptySummary.status, 200);
  assert.equal((await emptySummary.json()).evidence.sources.length, 2);

  const noReference = fixture({ missing: true, cf6: { valid: '2024-06-13' }, stationFile: rows.join('\n') });
  const missingDay = await noReference.worker.fetch(req(history));
  assert.equal(missingDay.status, 503);
  assert.equal((await missingDay.json()).error.code, 'WEATHER_OBSERVATION_MISSING');
  assert.equal(noReference.calls.length, 2, 'Avoid the full station download without an exact CF6 date');

  const flagged = await fixture({ stationFile: [...rows.slice(0, 2), row('PRCP', 1588, ' SW')].join('\n') }).worker.fetch(req(history));
  assert.equal(flagged.status, 503);
  assert.equal((await flagged.json()).error.code, 'WEATHER_QUALITY_FLAG');
});

test('NOAA compressed archive preserves exact-byte proof and refuses duplicate station measurements', async () => {
  const rows = ['USW00012839,20240612,TMAX,289,,,W,2400', 'USW00012839,20240612,TMIN,233,,,W,2400',
    'USW00012839,20240612,PRCP,1588,,,W,2400'];
  const archive = Buffer.concat([gzipSync(rows.join('\r\n')), Buffer.alloc(12)]);
  const response = await fixture({ missing: true, compressedFile: archive }).worker.fetch(req(history));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.precipitation_mm, 158.8);
  assert.match(body.evidence.sources[0].source_url, /USW00012839\.csv\.gz$/);
  assert.equal(body.evidence.sources[0].payload_sha256, createHash('sha256').update(archive).digest('hex'));

  const duplicate = gzipSync([...rows, rows.at(-1)].join('\n'));
  const refused = await fixture({ missing: true, compressedFile: duplicate }).worker.fetch(req(history));
  assert.equal(refused.status, 502);
  assert.equal((await refused.json()).error.code, 'INVALID_SOURCE_RESULT');
});

test('historical weather refuses uncertain station, calendar, archive and quality cases', async () => {
  const { worker, calls } = fixture();
  for (const [path, code] of [
    [history.replace('Miami%2C%20FL', 'Miami'), 'UNSUPPORTED_LOCATION'],
    [history.replace(date, '2024-02-30'), 'INVALID_DATE'],
    [history.replace(date, '2026-11-06'), 'NOT_PAST_DATE'],
    [history + '&date=' + date, 'DUPLICATE_PARAMETER']
  ]) {
    const response = await worker.fetch(req(path));
    assert.equal(response.status, 422);
    assert.equal((await response.json()).error.code, code);
  }
  assert.equal(calls.length, 0);
  for (const [options, code] of [
    [{ missing: true }, 'WEATHER_OBSERVATION_MISSING'],
    [{ weather: { TMAX_ATTRIBUTES: ',S,W' } }, 'WEATHER_QUALITY_FLAG'],
    [{ cf6: { high: 85 } }, 'WEATHER_SOURCE_DISAGREEMENT'],
    [{ cf6: { product: '202407011030-KMFL-CXUS52-CF6BOS' } }, 'INVALID_SOURCE_RESULT']
  ]) {
    const response = await fixture(options).worker.fetch(req(history));
    assert.ok(response.status >= 500);
    assert.equal((await response.json()).error.code, code);
  }
  const trace = await fixture({ weather: { PRCP: '0.0', PRCP_ATTRIBUTES: 'T,,W' }, cf6: { precip: 'T' } }).worker.fetch(req(history));
  assert.equal(trace.status, 200);
  assert.equal((await trace.json()).evidence.precipitation_trace, true);
});

test('gas quote retains exact wei and refuses disagreement, wrong chain and stale heads', async () => {
  const { worker, calls } = fixture();
  const response = await worker.fetch(new Request('https://test.example/v2/gas-price', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'base' })
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual([body.request_schema_version, body.response_format_version], [3, 3]);
  assert.equal(body.gas_price_gwei, 0.006);
  assert.equal(body.evidence.execution_fee_wei_21000, '126000000000');
  assert.equal(body.evidence.verification.sources.length, 2);
  assert.equal(Object.hasOwn(body, 'transfer_fee_usd'), false);
  assert.equal(calls.length, 2);
  assert.equal((await worker.fetch(req(gas.replace('base', 'ethereum')))).status, 422);
  assert.equal(calls.length, 2);
  for (const [rpc, code] of [
    [{ eth_gasPrice: '0x1' }, 'GAS_SOURCE_DISAGREEMENT'],
    [{ eth_chainId: '0x1' }, 'RPC_CHAIN_MISMATCH'],
    [{ eth_getBlockByNumber: { number: '0x200', timestamp: '0x1' } }, 'STALE_GAS_SOURCE']
  ]) {
    const refused = await fixture({ rpc }).worker.fetch(req(gas));
    assert.equal(refused.status, 503);
    assert.equal((await refused.json()).error.code, code);
  }
});

test('Ethereum gas consults a third operator only when both fresh quotes differ', async () => {
  const network = { ...ETHEREUM_MAINNET, reserve: { operator: 'Reserve', url: 'https://reserve.example' } };
  for (const scenario of [
    { prices: ['0x10', '0x10', '0x11'], status: 200, sources: ['dRPC', 'Allnodes PublicNode'] },
    { prices: ['0x10', '0x11', '0x10'], status: 200, sources: ['dRPC', 'Reserve'] },
    { prices: ['0x10', '0x11', '0x11'], status: 200, sources: ['Allnodes PublicNode', 'Reserve'] },
    { prices: ['0x10', '0x11', '0x12'], status: 503, error: 'GAS_SOURCE_DISAGREEMENT' },
    { prices: ['0x10', '0x11', '0x11'], stale: true, status: 503, error: 'STALE_GAS_SOURCE' },
    { prices: ['0x10', '0x11', '0x11'], wrongChain: true, status: 503, error: 'RPC_CHAIN_MISMATCH' }
  ]) {
    const calls = [];
    const providers = [...network.providers, network.reserve];
    const expansion = createMissionExpansion({
      gasNetworks: { ethereum: network }, now: () => now, fetchImpl: async (url, options) => {
        const index = providers.findIndex(provider => provider.url === url);
        if (index < 0) return new Response(null, { status: 503 });
        calls.push(index);
        const values = { eth_chainId: index === 2 && scenario.wrongChain ? '0xa' : '0x1',
          eth_gasPrice: scenario.prices[index],
          eth_getBlockByNumber: { number: '0x200', timestamp: index === 2 && scenario.stale ? '0x1' : '0x' + (now / 1000 - 2).toString(16) } };
        return Response.json(JSON.parse(options.body).map(({ id, method }) => ({ jsonrpc: '2.0', id, result: values[method] })));
      }
    });
    const worker = createV2Worker({ missionExpansion: expansion });
    const result = await worker.fetch(req('/v2/gas-price?chain=ethereum'));
    const body = await result.json();
    const disagreement = scenario.prices[0] !== scenario.prices[1];
    assert.equal(result.status, scenario.status);
    assert.deepEqual(calls, disagreement ? [0, 1, 2] : [0, 1]);
    if (scenario.error) {
      assert.equal(body.error.code, scenario.error);
      continue;
    }
    assert.deepEqual(body.evidence.verification.sources.map(source => source.operator), scenario.sources);
    assert.equal(body.evidence.price_wei, BigInt(disagreement ? scenario.prices[2] : scenario.prices[0]).toString());
    if (disagreement) {
      assert.equal(body.evidence.verification.recovery.replacement_operator, 'Reserve');
      assert.equal(body.evidence.verification.recovery.prior_rpc_cost.http_requests, 2);
      assert.equal(body.evidence.upstream.http_requests, 1);
    }
  }
});

test('Arbitrum gas quotes the shared recent base-fee block and refuses a different block', async () => {
  for (const mismatch of [false, true]) {
    const anchorCalls = [];
    const timestamp = '0x' + (now / 1000 - 2).toString(16);
    const hash = '0x' + 'a'.repeat(64);
    const expansion = createMissionExpansion({
      gasNetworks: { arbitrum: ARBITRUM_ONE }, now: () => now,
      fetchImpl: async (url, options) => {
        const alternate = new URL(url).hostname === 'arbitrum.drpc.org';
        const calls = JSON.parse(options.body);
        return Response.json(calls.map(({ id, method, params }) => {
          let result = '0xa4b1';
          if (method !== 'eth_chainId') {
            assert.equal(method, 'eth_getBlockByNumber');
            const tag = params[0];
            if (tag !== 'latest') anchorCalls.push(tag);
            result = tag === 'latest' ? { number: alternate ? '0x103' : '0x100', timestamp }
              : { number: '0xfe', timestamp, baseFeePerGas: '0x1312d00', hash: mismatch && alternate ? '0x' + 'b'.repeat(64) : hash };
          }
          return { jsonrpc: '2.0', id, result };
        }));
      }
    });
    const worker = createV2Worker({ missionExpansion: expansion });
    const response = await worker.fetch(req('/v2/gas-price?chain=Arbitrum+One'));
    const body = await response.json();
    assert.deepEqual(anchorCalls, ['0xfe', '0xfe']);
    if (mismatch) {
      assert.equal(response.status, 503);
      assert.equal(body.error.code, 'GAS_SOURCE_DISAGREEMENT');
    } else {
      assert.equal(response.status, 200);
      assert.equal(body.gas_price_gwei, 0.02);
      assert.equal(body.evidence.price_block.hash, hash);
      assert.equal(body.evidence.execution_fee_wei_21000, '420000000000');
    }
  }
});
