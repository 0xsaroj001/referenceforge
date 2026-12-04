import assert from 'node:assert/strict';
import test from 'node:test';
import { createIntentExpansion } from '../src/intent-expansion.mjs';
import { createV2Handler } from '../src/v2.mjs';

const timestamp = '2026-11-20T07:00:00Z';

function market({ pair = 'USD/CAD', bid, ask = bid, last = bid, tradeTime = timestamp }) {
  const calls = [];
  const handler = createV2Handler({ missionExpansion: createIntentExpansion({
    now: () => Date.parse(timestamp),
    fetchImpl: async url => {
      const request = new URL(url);
      calls.push(request);
      assert.equal(request.hostname, 'api.kraken.com');
      const result = request.pathname.endsWith('/Ticker')
        ? { [pair === 'USD/CAD' ? 'ZUSDZCAD' : 'ZEURZUSD']: { b: [bid], a: [ask] } }
        : { trades: [{ symbol: pair, price: last, trade_ts: tradeTime }] };
      return Response.json({ error: [], result });
    }
  }) });
  return { calls, convert: async (amount, target = 'CAD') => {
    const query = new URLSearchParams({ from_currency: 'USD', to_currency: target, amount });
    const response = await handler(new Request('https://test.example/v2/fx-convert-usd?' + query));
    return { status: response.status, body: await response.json() };
  } };
}

test('conversion rounds the exact midpoint product once, including half-cent ties', async () => {
  for (const [quote, amount, expected] of [
    ['1.005', '1', 1.01],
    ['1.0000000049', '99999000', 99999000.49],
    ['0.9999999951', '99999000', 99998999.51]
  ]) {
    const result = await market({ bid: quote }).convert(amount);
    assert.equal(result.status, 200);
    assert.equal(result.body.converted_amount, expected);
    assert.equal(result.body.evidence.sources.length, 2);
  }
  const inverse = await market({ pair: 'EUR/USD', bid: '1.249', ask: '1.251', last: '1.25' }).convert('1.08', 'EUR');
  assert.equal(inverse.body.converted_amount, 0.86);
  assert.equal(inverse.body.evidence.rate, 0.8);
});

test('invalid amount avoids market calls and stale or inconsistent quotes cannot fulfill conversion', async () => {
  const fixture = market({ bid: '1.05' });
  assert.equal((await fixture.convert('0')).body.error.code, 'CANONICAL_RANGE_REFUSAL');
  assert.equal(fixture.calls.length, 0);
  const stale = await market({ bid: '1.05', tradeTime: '2026-11-20T06:40:00Z' }).convert('1');
  assert.equal(stale.body.error.code, 'STALE_MARKET_DATA');
  const disagree = await market({ bid: '1.05', last: '1.20' }).convert('1');
  assert.equal(disagree.body.error.code, 'FX_QUOTE_DISAGREEMENT');
});
