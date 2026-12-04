import assert from 'node:assert/strict';
import test from 'node:test';
import { createIntentExpansion } from '../src/intent-expansion.mjs';
import { createV2Handler } from '../src/v2.mjs';

const today = '2026-12-04';
const cube = (date, rates) => `<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><Cube><Cube time="${date}">${
  Object.entries(rates).map(([code, rate]) => `<Cube currency="${code}" rate="${rate}"/>`).join('')}</Cube></Cube></gesmes:Envelope>`;

function quote(path, params, { xml = cube(today, { USD: '1.1600', JPY: '160.00', GBP: '0.8700', CAD: '1.6240', SEK: '10.8000' }), date = today } = {}) {
  const calls = [];
  const handler = createV2Handler({ missionExpansion: createIntentExpansion({
    now: () => Date.parse(`${date}T12:00:00Z`),
    fetchImpl: async url => {
      calls.push(String(url));
      return new Response(xml, { headers: { 'content-type': 'application/xml' } });
    }
  }) });
  return handler(new Request(`https://test.example/v2/${path}?${new URLSearchParams(params)}`)).then(async response => ({ status: response.status, body: await response.json(), calls }));
}

test('EUR, CAD and SEK per USD come from one ECB daily reference, never a live market', async () => {
  const eur = await quote('fx-usd-eur-mid', { currency: 'EUR' });
  assert.equal(eur.status, 200);
  assert.equal(eur.body.rate, 0.86206897); // 1 / 1.1600
  assert.deepEqual(eur.calls, ['https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml']);
  const cad = await quote('fx-usd-cad-mid', { currency: 'CAD' });
  assert.equal(cad.body.rate, 1.4); // 1.6240 / 1.1600
  assert.equal(cad.body.evidence.observed_on, today);
  const sek = await quote('ecb-usd-sek-reference', { currency: 'SEK' });
  assert.equal(sek.body.rate, 9.31034483); // 10.8000 / 1.1600
  assert.equal(sek.body.evidence.sek_per_eur, '10.8000');
});

test('a currency other than the route\'s own is refused with the code each route already published', async () => {
  assert.equal((await quote('fx-usd-eur-mid', { currency: 'CAD' })).body.error.code, 'UNSUPPORTED_FX_CURRENCY');
  assert.equal((await quote('fx-usd-cad-mid', { currency: 'USD' })).body.error.code, 'UNSUPPORTED_FX_CURRENCY');
  assert.equal((await quote('ecb-usd-sek-reference', { currency: 'EUR' })).body.error.code, 'UNSUPPORTED_CURRENCY');
});

test('stale, missing or duplicated reference rates refuse instead of answering', async () => {
  const stale = await quote('fx-usd-eur-mid', { currency: 'EUR' }, { date: '2026-12-10' });
  assert.equal(stale.status, 503);
  assert.equal(stale.body.error.code, 'STALE_REFERENCE_RATE');
  const noCad = await quote('fx-usd-cad-mid', { currency: 'CAD' }, { xml: cube(today, { USD: '1.1600', SEK: '10.8000' }) });
  assert.notEqual(noCad.status, 200);
  assert.equal(noCad.body.verified_answer, false);
  const twice = await quote('fx-usd-eur-mid', { currency: 'EUR' }, { xml: cube(today, { USD: '1.1600' }).replace('<Cube currency="USD" rate="1.1600"/>', '<Cube currency="USD" rate="1.1600"/><Cube currency="USD" rate="1.1700"/>') });
  assert.notEqual(twice.status, 200);
});
