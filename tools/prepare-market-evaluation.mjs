import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { marketTruthSources } from '../evaluator-v2/market-truth-sources.mjs';

const node = 'https://devnode.telegraphprotocol.com';
const ecb = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const directory = resolve('reports/market-evaluation', new Date().toISOString().replaceAll(':', '-'));

function fetchPublic(url) {
  return fetch(url, { signal: AbortSignal.timeout(12_000), redirect: 'error' });
}

function sourceUrl(descriptor, params) {
  const [endpoint] = descriptor.endpoints;
  const mapping = descriptor.intent_mapping[endpoint.intents[0]];
  const url = new URL(endpoint.external_path, descriptor.base_url);
  for (const [key, { from, value }] of Object.entries(mapping.input)) {
    const parameter = from === 'const' ? value : params[from];
    assert(parameter !== undefined, `Missing ${from}`);
    url.searchParams.set(key, parameter);
  }
  return url;
}

async function record(descriptor, check) {
  const [intent] = descriptor.semantics.supported_intents;
  const [contractResponse, poolResponse, results] = await Promise.all([
    fetchPublic(`${node}/engine/v1/intents/${intent}`),
    fetchPublic(`${node}/api/evalpool/status?intent_id=${intent}`),
    check()
  ]);
  assert.equal(contractResponse.status, 200);
  assert.equal(poolResponse.status, 200);
  const contract = await contractResponse.json();
  const mapping = descriptor.intent_mapping[intent];
  assert.equal(contract.intent_name, intent);
  assert.deepEqual(Object.keys(mapping.output), contract.response.fields.filter(field => field.scored).map(field => field.name));
  assert.deepEqual([...Object.values(mapping.input).map(field => field.from).filter(from => from !== 'const'),
    ...Object.keys(mapping.vars ?? {})].sort(), contract.request.params.map(param => param.name).sort());
  assert.equal(descriptor.auth.type, 'none');
  const pool = await poolResponse.json();
  const row = JSON.stringify({ label_kind: 'truth_source', source: descriptor }) + '\n';
  assert(Buffer.byteLength(row) < 32_000);
  const file = resolve(directory, `${intent}.jsonl`);
  await writeFile(file, row, { flag: 'wx' });
  return { intent, file, sha256: createHash('sha256').update(row).digest('hex'),
    request_version: contract.request.schema_version, response_version: contract.response.format_version,
    eligible_rows: pool.by_state.eligible, checks: results };
}

const [crypto, fx] = marketTruthSources;
await mkdir(directory, { recursive: true });
const settled = await Promise.allSettled([
  record(crypto, async () => {
    const cases = await Promise.all([['BTC', 'XBTUSD', 'XXBTZUSD'], ['ETH', 'ETHUSD', 'XETHZUSD'], ['SOL', 'SOLUSD', 'SOLUSD']].map(async ([symbol, pair, key]) => {
      const [quote, ticker, independentTicker] = await Promise.all([
        fetchPublic(sourceUrl(crypto, { symbol })),
        fetchPublic(`https://api.exchange.coinbase.com/products/${symbol}-USD/ticker`),
        fetchPublic(`https://api.kraken.com/0/public/Ticker?pair=${pair}`)
      ]);
      assert.equal(quote.status, 200);
      assert.equal(ticker.status, 200);
      const payload = await quote.json();
      const recentTrade = await ticker.json();
      assert.equal(independentTicker.status, 200);
      const kraken = await independentTicker.json();
      assert.deepEqual(kraken.error, []);
      const priceUsd = Number(payload.data.rates.USD), tradeUsd = Number(recentTrade.price);
      const krakenUsd = Number(kraken.result[key]?.c?.[0]);
      assert.equal(payload.data.currency, symbol);
      assert(Number.isFinite(priceUsd) && priceUsd > 0 && Number.isFinite(tradeUsd) && tradeUsd > 0);
      const difference = Math.abs(priceUsd - tradeUsd) / tradeUsd;
      assert(difference <= 0.02, `Coinbase quotes diverged by more than 2% for ${symbol}`);
      const independentDifference = Math.abs(priceUsd - krakenUsd) / krakenUsd;
      assert(krakenUsd > 0 && independentDifference <= 0.02, `Coinbase and Kraken diverged by more than 2% for ${symbol}`);
      return { symbol, price_usd: priceUsd, same_exchange_trade_usd: tradeUsd, kraken_usd: krakenUsd,
        relative_difference: difference, kraken_relative_difference: independentDifference };
    }));
    const invalid = await fetchPublic(sourceUrl(crypto, { symbol: 'ZZZ' }));
    assert.equal(invalid.status, 400);
    return [...cases, { symbol: 'ZZZ', status: invalid.status }];
  }),
  record(fx, async () => {
    const ecbResponse = await fetchPublic(ecb);
    assert.equal(ecbResponse.status, 200);
    const xml = await ecbResponse.text();
    const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
    assert(date);
    const rates = new Map([['EUR', 1], ...[...xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)]
      .map(([, code, rate]) => [code, Number(rate)])]);
    const cases = await Promise.all([['USD', 'EUR', 25], ['EUR', 'USD', 130], ['GBP', 'JPY', 7.5]].map(async ([base, quote, amount]) => {
      const response = await fetchPublic(sourceUrl(fx, { from_currency: base, to_currency: quote, amount }));
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.length, 1);
      assert.equal(data[0].date, date);
      assert.equal(data[0].base, base);
      assert.equal(data[0].quote, quote);
      const reference = rates.get(quote) / rates.get(base);
      assert(Math.abs(data[0].rate / reference - 1) < 0.0001, `ECB rate mismatch for ${base}/${quote}`);
      const converted = amount * data[0].rate;
      const wrongDirection = amount / data[0].rate;
      assert(Math.abs(wrongDirection / (amount * reference) - 1) > 0.01, 'The example must distinguish a reversed conversion');
      return { base, quote, amount, date, reference_rate: reference, rate: data[0].rate,
        converted_amount: converted, wrong_direction_control: wrongDirection };
    }));
    const invalid = await fetchPublic(sourceUrl(fx, { from_currency: 'USD', to_currency: 'ZZZ', amount: 50 }));
    assert(!invalid.ok || (await invalid.json()).length === 0, 'An unknown currency must not yield a rate');
    return [...cases, { base: 'USD', quote: 'ZZZ', status: invalid.status }];
  })
]);

const report = { checked_at: new Date().toISOString(), node_loader_verified: false,
  contributions: settled.filter(result => result.status === 'fulfilled').map(result => result.value),
  failures: settled.flatMap((result, index) => result.status === 'rejected'
    ? [{ intent: marketTruthSources[index].semantics.supported_intents[0], error: result.reason.message }] : []) };
await writeFile(resolve(directory, 'verification.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report, null, 2));
if (report.failures.length) process.exitCode = 1;
