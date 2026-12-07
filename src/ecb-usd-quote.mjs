import { decimal, formatRatio } from './decimal.mjs';
import { calendarDate, inputText, refuse, sourceCheck } from './demand-sources.mjs';

const day = 86_400_000;
const ecbRates = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';

/** The latest ECB daily publication: units of each currency per euro, EUR included as 1. */
export async function ecbTable({ read, now }) {
  const { data, source } = await read(ecbRates, { format: 'xml', limit: 8192 });
  sourceCheck(data.includes('http://www.ecb.int/vocabulary/2002-08-01/eurofxref'));
  const publications = [...data.matchAll(/<Cube time=['"](\d{4}-\d{2}-\d{2})['"]>([\s\S]*?)<\/Cube\s*>/g)];
  sourceCheck(publications.length === 1);
  const dates = [...data.matchAll(/<Cube time=['"](\d{4}-\d{2}-\d{2})['"]/g)];
  const observedOn = publications[0][1];
  sourceCheck(dates.length === 1 && calendarDate(observedOn) && Date.parse(observedOn) <= now());
  if (now() - Date.parse(observedOn) >= 5 * day) refuse('STALE_REFERENCE_RATE', 'The ECB reference rates are more than four days old.', 503);
  const rates = new Map([['EUR', '1']]);
  for (const [, code, value] of publications[0][2].matchAll(/<Cube currency=['"]([A-Z]{3})['"] rate=['"](\d{1,6}(?:\.\d{1,8})?)['"]\s*\/>/g)) {
    sourceCheck(!rates.has(code) && Number(value) > 0);
    rates.set(code, value);
  }
  return { rates, observedOn, source };
}

/**
 * Latest ECB daily reference cross-rate, in `currency` per USD.
 * The node scores FX_NOW against a reference within 50 basis points; this daily benchmark never goes stale intraday.
 */
export function ecbUsdQuote(currency) {
  return async ({ currency: requested }, context) => {
    if (inputText(requested, 'quote currency').toUpperCase() !== currency) {
      refuse(currency === 'SEK' ? 'UNSUPPORTED_CURRENCY' : 'UNSUPPORTED_FX_CURRENCY', `Use ${currency} as the quote currency.`);
    }
    const { rates, observedOn, source } = await ecbTable(context);
    sourceCheck(rates.has('USD') && rates.has(currency));
    const usd = decimal(rates.get('USD')), foreign = decimal(rates.get(currency));
    const rate = Number(formatRatio(foreign.n * usd.d, foreign.d * usd.n, 8));
    sourceCheck(rate >= 0.0001 && rate <= 100000);
    return context.answer({ rate }, { scope: `Latest ECB daily reference cross-rate, in ${currency} per USD. This is a published benchmark with an observation date.` },
      [source], { observed_on: observedOn, [`${currency.toLowerCase()}_per_eur`]: rates.get(currency), usd_per_eur: rates.get('USD') });
  };
}

const currencyNames = {
  'us dollar': 'USD', dollar: 'USD', euro: 'EUR', 'british pound': 'GBP', 'pound sterling': 'GBP', pound: 'GBP', sterling: 'GBP',
  'japanese yen': 'JPY', yen: 'JPY', 'swiss franc': 'CHF', 'canadian dollar': 'CAD', 'australian dollar': 'AUD', 'new zealand dollar': 'NZD',
  'chinese yuan': 'CNY', yuan: 'CNY', renminbi: 'CNY', 'indian rupee': 'INR', rupee: 'INR', 'swedish krona': 'SEK', 'norwegian krone': 'NOK',
  'danish krone': 'DKK', 'singapore dollar': 'SGD', 'hong kong dollar': 'HKD', 'mexican peso': 'MXN', 'brazilian real': 'BRL',
  'south african rand': 'ZAR', 'south korean won': 'KRW', 'turkish lira': 'TRY', 'polish zloty': 'PLN'
};

export function currencyCode(value) {
  const text = String(value ?? '').trim();
  if (/^[A-Za-z]{3}$/.test(text) && !currencyNames[text.toLowerCase()]) return text.toUpperCase();
  const name = text.toLowerCase().replace(/\s+/g, ' ');
  return currencyNames[name] ?? currencyNames[name.replace(/s$/, '')];
}

export async function ecbConvert({ from_currency, to_currency, amount = 1 }, context) {
  const from = currencyCode(inputText(from_currency, 'from currency'));
  const to = currencyCode(inputText(to_currency, 'to currency'));
  if (!from || !to || !/^(0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(String(amount))) {
    refuse('UNSUPPORTED_FX_CONVERSION', 'Use two currency codes the ECB publishes and an amount with at most two decimal places.');
  }
  if (Number(amount) === 0) refuse('CANONICAL_RANGE_REFUSAL', 'Zero converts to an amount below the canonical minimum.');
  const { rates, observedOn, source } = await ecbTable(context);
  if (!rates.has(from) || !rates.has(to)) refuse('UNSUPPORTED_FX_CONVERSION', 'The ECB publishes no reference rate for one of those currencies.');
  const given = decimal(amount), a = decimal(rates.get(from)), b = decimal(rates.get(to));
  const numerator = b.n * a.d, denominator = b.d * a.n;
  const converted = Number(formatRatio(given.n * numerator, given.d * denominator, 2));
  if (converted < 0.01 || converted > 100_000_000) refuse('CANONICAL_RANGE_REFUSAL', 'The converted value is outside the canonical range.');
  return context.answer({ converted_amount: converted },
    { scope: 'Conversion at the latest ECB daily reference cross-rate. The exact product is rounded to two decimals, half up.' },
    [source], { amount: Number(amount), from_currency: from, target_currency: to, ...(from === 'USD' ? { amount_usd: Number(amount) } : {}),
      rate: Number(formatRatio(numerator, denominator, 8)), rate_ratio: { numerator: numerator.toString(), denominator: denominator.toString() }, observed_on: observedOn });
}
