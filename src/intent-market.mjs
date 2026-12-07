import { demandRoute, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';
import { decimal, formatRatio } from './decimal.mjs';
import { ecbUsdQuote } from './ecb-usd-quote.mjs';

const assets = new Map([
  ['BTC', 'bitcoin'], ['ETH', 'ethereum'], ['SOL', 'solana']
]);
const paprikaAssets = { BTC: 'btc-bitcoin', ETH: 'eth-ethereum', SOL: 'sol-solana' };

function assetSymbol(value) {
  const key = inputText(value, 'asset').toUpperCase();
  const symbol = [...assets].find(([code, id]) => key === code || key === id.toUpperCase())?.[0];
  if (!symbol) refuse('UNSUPPORTED_ASSET', 'Use BTC, ETH, or SOL.');
  return symbol;
}

function freshTimestamp(value, now, maxAge) {
  sourceCheck(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value));
  const age = now() - Date.parse(value);
  sourceCheck(Number.isFinite(age) && age >= -15_000);
  if (age > maxAge) refuse('STALE_MARKET_DATA', 'The market observation exceeds the permitted age.', 503);
}

function usdPrice(value) {
  sourceCheck(typeof value === 'string' && /^\d{1,8}(?:\.\d{1,24})?$/.test(value));
  const price = Number(value);
  sourceCheck(price >= 0.000001 && price <= 10_000_000);
  return price;
}

export async function corroboratedUsdQuote(symbol, { read, now }) {
  const [coinbase, kraken] = await Promise.all([
    read(`https://api.coinbase.com/v2/prices/${symbol}-USD/spot`, { limit: 4096 }),
    read(queryUrl('https://api.kraken.com/0/public/PostTrade', { symbol: symbol + '/USD', count: 1 }), { limit: 8192 })
  ]);
  const quote = coinbase.data?.data, trades = kraken.data?.result?.trades;
  sourceCheck(quote?.base === symbol && quote.currency === 'USD' &&
    Array.isArray(kraken.data?.error) && kraken.data.error.length === 0 &&
    Array.isArray(trades) && trades.length === 1);
  const [trade] = trades;
  sourceCheck(trade?.symbol === symbol + '/USD' && trade.quote_asset === 'USD');
  freshTimestamp(trade.trade_ts, now, 120_000);
  const prices = [usdPrice(quote.amount), usdPrice(trade.price)];
  if (Math.max(...prices) / Math.min(...prices) > 1.01) {
    refuse('MARKET_SOURCE_DISAGREEMENT', 'The two USD price observations differ by more than 1%.', 503);
  }
  return { prices, coinbaseExact: quote.amount, sources: [coinbase.source, kraken.source], kraken_trade_time: trade.trade_ts };
}

async function spot({ symbol: requested }, ctx) {
  const symbol = assetSymbol(requested);
  const { prices, sources, kraken_trade_time } = await corroboratedUsdQuote(symbol, ctx);
  return ctx.answer({ price_usd: prices[0] },
    { scope: 'Coinbase USD spot reference corroborated by a recent Kraken trade within 1%.' },
    sources, { symbol, kraken_trade_time, coinbase_price_usd: prices[0], kraken_trade_price_usd: prices[1] });
}

async function capitalization({ asset }, { read, answer, now }) {
  const symbol = assetSymbol(asset);
  const id = assets.get(symbol);
  const { data, source } = await read(queryUrl('https://api.coingecko.com/api/v3/coins/markets', {
    vs_currency: 'usd', ids: id, per_page: 1
  }), { limit: 8192 });
  sourceCheck(Array.isArray(data) && data.length === 1);
  const [row] = data;
  sourceCheck(row?.id === id && row.symbol === symbol.toLowerCase() &&
    [row.market_cap, row.total_volume].every(value => Number.isFinite(value) && value >= 0 && value <= 1e15) &&
    Number.isFinite(row.circulating_supply) && row.circulating_supply > 0 && row.circulating_supply <= 1e15);
  freshTimestamp(row.last_updated, now, 600_000);
  return answer({ asset: symbol, market_cap_usd: row.market_cap, volume_24h_usd: row.total_volume,
    metrics: `Reported circulating supply: ${row.circulating_supply} ${symbol}`, as_of: row.last_updated },
  { scope: 'CoinGecko published market capitalization, volume and circulating supply for one identified crypto asset.' },
  [source], { coin_id: id });
}

// Larger listed assets for market capitalization only. Each id was read from CoinPaprika and each symbol from Coinbase spot on 2026-12-04.
const capitalizationAssets = new Map(Object.entries({
  BTC: ['btc-bitcoin', 'bitcoin'], ETH: ['eth-ethereum', 'ethereum'], SOL: ['sol-solana', 'solana'], XRP: ['xrp-xrp', 'ripple'],
  BNB: ['bnb-binance-coin', 'binance coin'], DOGE: ['doge-dogecoin', 'dogecoin'], ADA: ['ada-cardano', 'cardano'], TRX: ['trx-tron', 'tron'],
  AVAX: ['avax-avalanche', 'avalanche'], LINK: ['link-chainlink', 'chainlink'], DOT: ['dot-polkadot', 'polkadot'], LTC: ['ltc-litecoin', 'litecoin'],
  SHIB: ['shib-shiba-inu', 'shiba inu'], BCH: ['bch-bitcoin-cash', 'bitcoin cash'], XLM: ['xlm-stellar', 'stellar'], ATOM: ['atom-cosmos', 'cosmos'],
  UNI: ['uni-uniswap', 'uniswap'], ETC: ['etc-ethereum-classic', 'ethereum classic'], NEAR: ['near-near-protocol', 'near protocol'],
  USDT: ['usdt-tether', 'tether'], USDC: ['usdc-usd-coin', 'usd coin'], HBAR: ['hbar-hedera-hashgraph', 'hedera'], APT: ['apt-aptos', 'aptos'],
  ARB: ['arb-arbitrum', 'arbitrum'], OP: ['op-optimism', 'optimism'], ICP: ['icp-internet-computer', 'internet computer'],
  FIL: ['fil-filecoin', 'filecoin'], POL: ['pol-polygon-ecosystem-token', 'polygon']
}));

export function capitalizationSymbol(value) {
  const key = inputText(value, 'asset').toLowerCase().replace(/\b(?:market cap(?:italization)?|price|usd|token|coin|of|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [symbol, [, name]] of capitalizationAssets) {
    if (key === symbol.toLowerCase() || key === name || key === name.replace(' ', '-') || key === name.replace(' ', '')) return symbol;
  }
  if (key === 'matic' || key === 'matic network') return 'POL';
  refuse('UNSUPPORTED_ASSET', 'Use the name or ticker of a major listed crypto asset such as BTC, ETH, SOL, XRP, BNB, DOGE, ADA, LINK or USDT.');
}

export async function portfolioCapitalization({ asset }, { read, answer, now }) {
  const symbol = capitalizationSymbol(asset);
  const id = capitalizationAssets.get(symbol)[0];
  const [{ quote, source, publisher, observedAt, retrievalTime }, spot] = await Promise.all([
    marketSnapshot(symbol, id, read), read(`https://api.coinbase.com/v2/prices/${symbol}-USD/spot`, { limit: 4096 })
  ]);
  const corroborated = spot.data?.data;
  sourceCheck(corroborated?.base === symbol && corroborated.currency === 'USD' &&
    [quote.market_cap, quote.volume_24h, quote.price].every(value => Number.isFinite(value) && value > 0 && value <= 1e15));
  freshTimestamp(observedAt, now, 900_000);
  const spotPrice = usdPrice(corroborated.amount);
  if (Math.abs(spotPrice / quote.price - 1) > 0.04) refuse('MARKET_SOURCE_DISAGREEMENT', 'The published market prices differ by more than 4%.', 503);
  return answer({ asset: symbol, market_cap_usd: quote.market_cap, volume_24h_usd: quote.volume_24h,
    metrics: `Published reference price: ${quote.price} USD`, as_of: observedAt },
  { scope: `${publisher} published USD capitalization and volume. Coinbase corroborates the underlying asset price only.`,
    as_of: retrievalTime ? 'Retrieval time. The publisher supplies no observation timestamp.' : 'Publisher observation timestamp.' },
  [source, spot.source], { publisher, reported_price_usd: quote.price, corroborating_spot_usd: spotPrice });
}

// CoinLore ids read from its ticker list on 2026-12-07. It is the one market source that answers from the Worker; it lists no POL.
const coinLoreAssets = {
  BTC: ['90', 'bitcoin'], ETH: ['80', 'ethereum'], SOL: ['48543', 'solana'], XRP: ['58', 'ripple'], BNB: ['2710', 'binance-coin'],
  DOGE: ['2', 'dogecoin'], ADA: ['257', 'cardano'], TRX: ['2713', 'tron'], AVAX: ['44883', 'avalanche'], LINK: ['2751', 'chainlink'],
  DOT: ['45219', 'polkadot'], LTC: ['1', 'litecoin'], SHIB: ['45088', 'shiba-inu'], BCH: ['2321', 'bitcoin-cash'], XLM: ['89', 'stellar'],
  ATOM: ['33830', 'cosmos'], UNI: ['47305', 'uniswap'], ETC: ['118', 'ethereum-classic'], NEAR: ['48563', 'near-protocol'],
  USDT: ['518', 'tether'], USDC: ['33285', 'usd-coin'], HBAR: ['48555', 'hedera-hashgraph'], APT: ['111341', 'aptos'],
  ARB: ['93847', 'arbitrum'], OP: ['70497', 'optimism'], ICP: ['47311', 'dfinity'], FIL: ['32607', 'filecoin']
};

async function marketSnapshot(symbol, paprikaId, read) {
  try {
    const { data, source } = await read('https://api.coinpaprika.com/v1/tickers/' + paprikaId, { limit: 8192, retryTransient: false });
    sourceCheck(data?.id === paprikaId && data.symbol === symbol && data.quotes?.USD);
    return { quote: data.quotes.USD, source, publisher: 'CoinPaprika', observedAt: data.last_updated };
  } catch (error) {
    if (error.code !== 'SOURCE_UNAVAILABLE') throw error;
  }
  const id = assets.get(symbol);
  if (id) try {
    const { data, source } = await read(queryUrl('https://api.coingecko.com/api/v3/coins/markets', { vs_currency: 'usd', ids: id }),
      { limit: 8192, retryTransient: false });
    const row = Array.isArray(data) && data.length === 1 && data[0];
    sourceCheck(row?.id === id && row.symbol === symbol.toLowerCase());
    return { quote: { market_cap: row.market_cap, volume_24h: row.total_volume, price: row.current_price }, source,
      publisher: 'CoinGecko', observedAt: row.last_updated };
  } catch (error) {
    if (error.code !== 'SOURCE_UNAVAILABLE') throw error;
  }
  const lore = coinLoreAssets[symbol];
  if (!lore) refuse('SOURCE_UNAVAILABLE', 'The published market source did not answer.', 503);
  const [loreId, nameId] = lore;
  const { data, source } = await read(queryUrl('https://api.coinlore.net/api/ticker/', { id: loreId }), { limit: 8192 });
  const row = Array.isArray(data) && data.length === 1 && data[0];
  sourceCheck(row?.id === loreId && row.symbol === symbol && row.nameid === nameId &&
    typeof row.market_cap_usd === 'string' && /^\d{1,16}(?:\.\d{1,8})?$/.test(row.market_cap_usd));
  return { quote: { market_cap: Number(row.market_cap_usd), volume_24h: row.volume24, price: usdPrice(row.price_usd) },
    source, publisher: 'CoinLore', observedAt: source.fetched_at, retrievalTime: true };
}

function fxRate(currency, pair, tickerKey, invert) {
  return async ({ currency: requested }, { read, answer, now }) => {
    if (inputText(requested, 'quote currency').toUpperCase() !== currency) {
      refuse('UNSUPPORTED_FX_CURRENCY', 'Use the declared quote currency ' + currency + '.');
    }
    const [ticker, recent] = await Promise.all([
      read(queryUrl('https://api.kraken.com/0/public/Ticker', { pair: pair.replace('/', '') }), { limit: 8192 }),
      read(queryUrl('https://api.kraken.com/0/public/PostTrade', { symbol: pair, count: 1 }), { limit: 8192 })
    ]);
    const quote = ticker.data?.result?.[tickerKey], trades = recent.data?.result?.trades;
    sourceCheck(Array.isArray(ticker.data?.error) && !ticker.data.error.length &&
      Array.isArray(recent.data?.error) && !recent.data.error.length &&
      Array.isArray(trades) && trades.length === 1 && trades[0]?.symbol === pair);
    const [trade] = trades;
    freshTimestamp(trade.trade_ts, now, 600_000);
    const ask = usdPrice(quote?.a?.[0]), bid = usdPrice(quote?.b?.[0]), last = usdPrice(trade.price);
    sourceCheck(ask >= bid && ask / bid < 1.02);
    const midpoint = (ask + bid) / 2;
    if (Math.abs(midpoint / last - 1) > 0.02) refuse('FX_QUOTE_DISAGREEMENT', 'The FX midquote differs materially from the recent trade.', 503);
    const bidExact = decimal(quote.b[0]), askExact = decimal(quote.a[0]);
    const midNumerator = bidExact.n * askExact.d + askExact.n * bidExact.d;
    const midDenominator = 2n * askExact.d * bidExact.d;
    const numerator = invert ? midDenominator : midNumerator;
    const denominator = invert ? midNumerator : midDenominator;
    const rate = Number(formatRatio(numerator, denominator, 8));
    sourceCheck(rate >= 0.0001 && rate <= 100000);
    return answer({ rate }, { scope: 'Kraken best bid/ask midpoint expressed as quote currency per USD, checked against a recent trade from that market.' },
      [ticker.source, recent.source], { quote_currency: currency, market_pair: pair, bid, ask, trade_time: trade.trade_ts,
        rate_ratio: { numerator: numerator.toString(), denominator: denominator.toString() } });
  };
}

const usdToEur = fxRate('EUR', 'EUR/USD', 'ZEURZUSD', true);
const usdToCad = fxRate('CAD', 'USD/CAD', 'ZUSDZCAD', false);
/** The live Kraken midquote: priced into CURRENCY_EXCHANGE_CONVERT and compared with the ECB reference by tools/compare-fx-references.mjs. */
export const krakenUsdQuotes = { EUR: usdToEur, CAD: usdToCad };

async function convertFx({ from_currency, to_currency, amount = 1 }, ctx) {
  const from = inputText(from_currency, 'from currency').toUpperCase();
  const to = inputText(to_currency, 'to currency').toUpperCase();
  if (from !== 'USD' || !['EUR', 'CAD'].includes(to) || !/^(0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(String(amount))) {
    refuse('UNSUPPORTED_FX_CONVERSION', 'Use USD to EUR or CAD with a valid USD amount to cents.');
  }
  if (Number(amount) === 0) refuse('CANONICAL_RANGE_REFUSAL', 'Zero converts to an amount below the canonical minimum.');
  const quote = await (to === 'EUR' ? usdToEur : usdToCad)({ currency: to }, ctx);
  const rate = quote.result.rate_ratio;
  const usd = decimal(amount);
  const converted = Number(formatRatio(usd.n * BigInt(rate.numerator), usd.d * BigInt(rate.denominator), 2));
  if (converted < 0.01 || converted > 100_000_000) refuse('CANONICAL_RANGE_REFUSAL', 'The converted value is outside the canonical range.');
  return ctx.answer({ converted_amount: converted }, { scope: 'USD to EUR or CAD at the corroborated Kraken midquote. The exact product is rounded to cents, half up.' },
    quote.result.sources, { amount_usd: Number(amount), target_currency: to, rate: quote.answer.rate, rate_ratio: rate, trade_time: quote.result.trade_time });
}

export const foreignExchangeEndpoints = [
  demandRoute('FX_NOW_EUR', 'fx-usd-eur-mid', [3, 1], 'Current Kraken EUR per USD reference from the inverted EUR/USD bid/ask midpoint.',
    [parameter('currency', 'Use EUR.')], { rate: '{key} per USD' }, ecbUsdQuote('EUR')),
  demandRoute('FX_NOW_CAD', 'fx-usd-cad-mid', [3, 1], 'Current Kraken CAD per USD reference from the USD/CAD bid/ask midpoint.',
    [parameter('currency', 'Use CAD.')], { rate: '{key} per USD' }, ecbUsdQuote('CAD')),
  demandRoute('CURRENCY_EXCHANGE_CONVERT', 'fx-convert-usd', [4, 1], 'Convert a USD amount to EUR or CAD using the corroborated midpoint.',
    [parameter('from_currency', 'Use USD.'), parameter('to_currency', 'Use EUR or CAD.'),
      { ...parameter('amount', 'USD amount with up to two decimal places, defaults to 1 when omitted.', 'number'), optional: true }],
    { converted_amount: '{key}' }, convertFx)
];

export const marketEndpoints = [
  demandRoute('CRYPTO_PRICE_USD', 'crypto-spot', [3, 1],
    'Coinbase USD spot reference corroborated by a timestamped Kraken trade, for BTC, ETH or SOL.',
    [parameter('symbol', 'Use BTC, ETH, or SOL.')], { price_usd: 'US dollars' }, spot),
  demandRoute('FINANCIAL_DATA_GENERAL', 'crypto-market-data', [1, 1],
    'CoinGecko market capitalization and 24-hour volume for BTC, ETH or SOL.',
    [parameter('asset', 'Use BTC, ETH, or SOL.')],
    { asset: null, market_cap_usd: 'USD', volume_24h_usd: 'USD', metrics: null, as_of: null }, capitalization)
];
