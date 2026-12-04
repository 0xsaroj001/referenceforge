import assert from 'node:assert/strict';
import test from 'node:test';
import { createIntentExpansion } from '../src/intent-expansion.mjs';
import { createV2Handler } from '../src/v2.mjs';

const now = () => Date.parse('2026-11-24T09:00:00Z');
const h15Url = 'https://www.federalreserve.gov/releases/h15/';

function page({ duplicate = false, old = false } = {}) {
  const dates = old ? [2, 3, 4, 5, 6] : [16, 17, 18, 19, 20];
  const column = (day, i) => `<th id="col${i + 1}">2026<br>Nov<br>${day}</th>`;
  const value = (rate, i) => `<td headers="primeRate col${i + 1}">&nbsp;${rate}&nbsp;</td>`;
  const primeRow = '<tr><th id="primeRate" class="stub">Bank prime loan <a href="#fn2">2</a></th>' +
    ['7.25', '7.25', '7.25', '7.00', 'n.a.'].map(value).join('') + '</tr>';
  return '<div>Release date: November 23, 2026</div><table id="h15table"><thead><tr><th>Instruments</th>' +
    dates.map(column).join('') + '</tr></thead><tbody>' + primeRow + (duplicate ? primeRow : '') + '</tbody></table>';
}

function fixture(html, prime = '2026-11-09,6.99') {
  const calls = [];
  const missionExpansion = createIntentExpansion({ now, fetchImpl: async url => {
    calls.push(url);
    if (url === h15Url) return new Response(html);
    const parsed = new URL(url);
    const series = parsed.searchParams.get('id');
    assert.equal(parsed.origin, 'https://fred.stlouisfed.org');
    return new Response('observation_date,' + series + '\n' + (series === 'DPRIME' ? prime : '2026-11-19,7.28'));
  } });
  const handler = createV2Handler({ missionExpansion });
  return { calls, async get(path, params) {
    const response = await handler(new Request('https://test.example/v2/' + path + '?' + new URLSearchParams(params)));
    return { status: response.status, body: await response.json() };
  } };
}

test('H.15 uses the newest actual prime row with its observation date and keeps the mortgage source separate', async () => {
  const f = fixture(page());
  const quote = await f.get('published-loan-benchmark', { rate: 'prime' });
  assert.equal(quote.status, 200);
  assert.equal(quote.body.rate_pct, 7);
  assert.equal(quote.body.evidence.observed_on, '2026-11-19');
  assert.equal(quote.body.evidence.sources[0].source_url, h15Url);

  const compare = await f.get('compare-loan-benchmarks', { task: 'Compare US bank prime loan rate with Freddie Mac 30-year fixed mortgage average' });
  assert.equal(compare.status, 200);
  assert.equal(compare.body.brief, 'Mortgage minus prime was 0.2800 percentage points.');
  assert.deepEqual(compare.body.evidence.observations.map(x => [x.series, x.date, x.rate_pct]),
    [['DPRIME', '2026-11-19', '7.00'], ['MORTGAGE30US', '2026-11-19', '7.28']]);
});

test('ambiguous or stale Board rows require a fresh FRED observation', async () => {
  const f = fixture(page({ duplicate: true }), '2026-11-20,7.08');
  const recovered = await f.get('published-loan-benchmark', { rate: 'prime' });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.rate_pct, 7.08);
  assert.equal(recovered.body.evidence.publication, 'FRED');
  assert.equal(f.calls.length, 2);

  const g = fixture(page({ old: true }));
  const stale = await g.get('published-loan-benchmark', { rate: 'prime' });
  assert.equal(stale.status, 503);
  assert.equal(stale.body.error.code, 'STALE_BENCHMARK');
  assert(!Object.hasOwn(stale.body, 'rate_pct'));
});
