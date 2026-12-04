import { decimal, formatRatio } from './decimal.mjs';
import { calendarDate, inputText, refuse, sourceCheck } from './demand-sources.mjs';

const day = 86_400_000;
const ecbRates = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';

/**
 * Latest ECB daily reference cross-rate, in `currency` per USD. EUR is the ECB base, so its rate is the inverse of the
 * published USD rate; every other currency is its published rate divided by the USD rate.
 * The node scores FX_NOW against a daily reference within 50 basis points: this source holds 0.98 on SEK, a live
 * Kraken midpoint held 0.63 to 0.80 on EUR and CAD with zeros whenever the market moved past the tolerance.
 */
export function ecbUsdQuote(currency) {
  return async ({ currency: requested }, { read, now, answer }) => {
    if (inputText(requested, 'quote currency').toUpperCase() !== currency) {
      refuse(currency === 'SEK' ? 'UNSUPPORTED_CURRENCY' : 'UNSUPPORTED_FX_CURRENCY', `Use ${currency} as the quote currency.`);
    }
    const { data, source } = await read(ecbRates, { format: 'xml', limit: 8192 });
    sourceCheck(data.includes('http://www.ecb.int/vocabulary/2002-08-01/eurofxref'));
    const publications = [...data.matchAll(/<Cube time=['"](\d{4}-\d{2}-\d{2})['"]>([\s\S]*?)<\/Cube\s*>/g)];
    sourceCheck(publications.length === 1);
    const dates = [...data.matchAll(/<Cube time=['"](\d{4}-\d{2}-\d{2})['"]/g)];
    const observedOn = publications[0][1];
    sourceCheck(dates.length === 1 && calendarDate(observedOn) && Date.parse(observedOn) <= now());
    if (now() - Date.parse(observedOn) >= 5 * day) refuse('STALE_REFERENCE_RATE', 'The ECB reference rates are more than four days old.', 503);
    const rates = new Map();
    for (const [, code, value] of publications[0][2].matchAll(/<Cube currency=['"]([A-Z]{3})['"] rate=['"]([1-9]\d{0,2}(?:\.\d{1,8})?)['"]\s*\/>/g)) {
      sourceCheck(!rates.has(code));
      rates.set(code, value);
    }
    sourceCheck(rates.has('USD') && (currency === 'EUR' || rates.has(currency)));
    const usd = decimal(rates.get('USD'));
    const foreign = currency === 'EUR' ? { n: 1n, d: 1n } : decimal(rates.get(currency));
    const rate = Number(formatRatio(foreign.n * usd.d, foreign.d * usd.n, 8));
    sourceCheck(rate >= 0.0001 && rate <= 100000);
    return answer({ rate }, { scope: `Latest ECB daily reference cross-rate, in ${currency} per USD. This is a published benchmark with an observation date.` },
      [source], { observed_on: observedOn, [`${currency.toLowerCase()}_per_eur`]: currency === 'EUR' ? '1' : rates.get(currency), usd_per_eur: rates.get('USD') });
  };
}
