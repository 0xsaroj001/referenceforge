import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { decimal, formatRatio } from '../src/decimal.mjs';
import { calendarDate, createDemandSources } from '../src/demand-sources.mjs';
import { krakenUsdQuotes } from '../src/intent-market.mjs';

const { values } = parseArgs({ options: { currency: { type: 'string', default: 'EUR' } } });
const currency = values.currency.toUpperCase();
assert(['EUR', 'CAD'].includes(currency), 'Use --currency EUR or CAD');
const now = Date.now;
const deadline = AbortSignal.timeout(12_000);
const sources = createDemandSources(fetch, now);
const read = (url, options) => sources.read(url, deadline, options);
const [live, daily, spot] = await Promise.allSettled([
  krakenUsdQuotes[currency]({ currency }, { read, now, answer: sources.answer }),
  read('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', { format: 'xml', limit: 8192 }),
  read(`https://api.coinbase.com/v2/prices/${currency}-USD/spot`, { limit: 4096 })
]);

function observation(result, readRate) {
  try {
    if (result.status === 'rejected') throw result.reason;
    return readRate(result.value);
  } catch (error) {
    return { error: error.code ?? error.name, detail: error.message };
  }
}

const kraken = observation(live, ({ answer, result }) => ({ rate: answer.rate, last_trade_at: result.trade_time, sources: result.sources }));
const ecb = observation(daily, ({ data, source }) => {
  assert(data.includes('http://www.ecb.int/vocabulary/2002-08-01/eurofxref'), 'Expected the ECB rate namespace');
  const publications = [...data.matchAll(/<Cube time=['"](\d{4}-\d{2}-\d{2})['"]>([\s\S]*?)<\/Cube\s*>/g)];
  assert.equal(publications.length, 1, 'Expected one ECB publication');
  const [, date, rows] = publications[0];
  assert(calendarDate(date) && Date.parse(date) <= now() && now() - Date.parse(date) < 5 * 86_400_000, 'Missing or stale ECB publication date');
  const cross = code => {
    const entries = [...rows.matchAll(new RegExp(`<Cube currency=['"]${code}['"] rate=['"]([1-9]\\d{0,2}(?:\\.\\d{1,8})?)['"]\\s*/>`, 'g'))];
    assert.equal(entries.length, 1, `Expected one ${code} quote from the ECB`);
    return decimal(entries[0][1]);
  };
  const usd = cross('USD'), target = currency === 'EUR' ? decimal('1') : cross(currency);
  return { rate: Number(formatRatio(target.n * usd.d, target.d * usd.n, 8)), publication_date: date, source };
});
const coinbase = observation(spot, ({ data, source }) => {
  const quote = data?.data;
  assert(quote?.base === currency && quote.currency === 'USD' && typeof quote.amount === 'string', 'Unexpected Coinbase spot pair');
  const price = decimal(quote.amount);
  assert(price.n > 0n, 'Coinbase spot price is outside range');
  const rate = Number(formatRatio(price.d, price.n, 8));
  assert(rate >= 0.0001 && rate <= 100000, 'Inverted spot rate is outside range');
  return { rate, source };
});
const difference = reference => Number.isFinite(kraken.rate) && Number.isFinite(reference.rate)
  ? Number(((kraken.rate / reference.rate - 1) * 10_000).toFixed(2)) : null;
console.log(JSON.stringify({ checked_at: new Date().toISOString(), units: `${currency} per USD`,
  kraken_midquote: kraken, coinbase_spot: coinbase, ecb_daily_reference: ecb,
  midpoint_bps_vs_coinbase: difference(coinbase), midpoint_bps_vs_ecb: difference(ecb) }, null, 2));
if ([kraken, coinbase, ecb].some(row => row.error)) process.exitCode = 1;
