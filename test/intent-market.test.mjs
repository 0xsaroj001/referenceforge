import assert from 'node:assert/strict';
import test from 'node:test';
import { currencyCode } from '../src/ecb-usd-quote.mjs';
import { supplyToken } from '../src/intent-chain-state.mjs';
import { createIntentExpansion } from '../src/intent-expansion.mjs';
import { createV2Handler } from '../src/v2.mjs';

const xml = '<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><Cube><Cube time="2026-12-04">' +
  Object.entries({ USD: '1.2500', JPY: '160.00', GBP: '0.8000', CAD: '1.5000' }).map(([code, rate]) => `<Cube currency="${code}" rate="${rate}"/>`).join('') + '</Cube></Cube></gesmes:Envelope>';

async function convert(from_currency, to_currency, amount = '100') {
  const calls = [];
  const handler = createV2Handler({ missionExpansion: createIntentExpansion({
    now: () => Date.parse('2026-12-04T18:00:00Z'),
    fetchImpl: async url => { calls.push(String(url)); return new Response(xml, { headers: { 'content-type': 'application/xml' } }); }
  }) });
  const response = await handler(new Request('https://test.example/v2/fx-convert-usd?' + new URLSearchParams({ from_currency, to_currency, amount })));
  return { status: response.status, body: await response.json(), calls };
}

test('conversion uses the ECB cross-rate for any published pair, including a rate below one', async () => {
  for (const [from, to, amount, expected] of [['USD', 'EUR', '100', 80], ['USD', 'GBP', '100', 64], ['USD', 'JPY', '100', 12800],
    ['GBP', 'USD', '64', 100], ['EUR', 'JPY', '2', 320], ['US Dollars', 'Japanese Yen', '1', 128]]) {
    const result = await convert(from, to, amount);
    assert.equal(result.status, 200, `${from} to ${to}`);
    assert.equal(result.body.converted_amount, expected, `${from} to ${to}`);
    assert.equal(result.body.evidence.sources.length, 1);
  }
});

test('zero, unpublished currencies and bad amounts refuse', async () => {
  const zero = await convert('USD', 'EUR', '0');
  assert.equal(zero.body.error.code, 'CANONICAL_RANGE_REFUSAL');
  assert.equal(zero.calls.length, 0);
  assert.equal((await convert('XAU', 'EUR')).body.error.code, 'UNSUPPORTED_FX_CONVERSION');
  assert.equal((await convert('USD', 'EUR', '1e9')).body.error.code, 'UNSUPPORTED_FX_CONVERSION');
  assert.equal(currencyCode('yen'), 'JPY');
  assert.equal(currencyCode('doubloons'), undefined);
});

test('token supply accepts a ticker or contract with or without the Ethereum prefix', () => {
  const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  for (const written of ['USDC', 'ethereum:USDC', 'eip155:1:usdc', 'USDC on Ethereum', usdc, `ethereum:${usdc}`]) {
    assert.deepEqual(supplyToken(written), { contract: usdc, decimals: 6n }, written);
  }
  assert.equal(supplyToken('WBTC').decimals, 8n);
  assert.equal(supplyToken('0x' + '1'.repeat(40)).decimals, null);
  for (const other of ['base:USDC', 'solana:USDC', 'DOGE', '']) assert.equal(supplyToken(other), undefined, other);
});
