// Public reference descriptors for the Anjoman evaluation pool.
const currency = (name, description) => ({ name, type: 'string', intents: ['*'], description });

function descriptor({ intent, slug, name, baseUrl, path, description, parameters, input, vars, output }) {
  return {
    version: '1', kind: 'miner', id: 0, slug, name, protocol: 'generic', description,
    base_url: baseUrl, auth: { type: 'none' },
    endpoints: [{ path, external_path: path, method: 'GET', description, intents: [intent],
      params: { query: { required: parameters } } }],
    semantics: { supported_intents: [intent] },
    intent_mapping: { [intent]: { endpoint: path, input, ...(vars ? { vars } : {}), output } }
  };
}

export const marketTruthSources = [
  descriptor({
    intent: 'CRYPTO_PRICE_USD', slug: 'referenceforge-coinbase-crypto-usd', name: 'Coinbase crypto USD exchange rate',
    baseUrl: 'https://api.coinbase.com', path: '/v2/exchange-rates',
    description: 'Public indicative Coinbase exchange rate in US dollars per unit of a supported crypto asset.',
    parameters: [{ ...currency('currency', 'Uppercase Coinbase crypto asset code. Coverage is BTC, ETH and SOL.'),
      accepted_fields: ['BTC', 'ETH', 'SOL'].map(value => ({ value, intents: ['*'] })) }],
    input: { currency: { from: 'symbol', how: 'Uppercase crypto asset code.' } },
    output: { price_usd: { path: 'data.rates.USD', unit: 'US dollars' } }
  }),
  descriptor({
    intent: 'CURRENCY_EXCHANGE_CONVERT', slug: 'referenceforge-ecb-currency-convert', name: 'ECB reference conversion via Frankfurter',
    baseUrl: 'https://api.frankfurter.dev', path: '/v2/rates',
    description: 'Convert an amount between distinct ECB-supported currencies using the latest published daily reference rate.',
    parameters: [currency('base', 'Uppercase source ISO 4217 currency.'), currency('quotes', 'One distinct uppercase target ISO 4217 currency.'),
      currency('providers', 'Use the ECB data provider.')],
    input: { base: { from: 'from_currency' }, quotes: { from: 'to_currency' }, providers: { from: 'const', value: 'ECB' } },
    vars: { amount: 'Exact numeric amount in the source currency, as requested.' },
    output: { converted_amount: { formula: '{amount} * 0.rate', unit: '{key}' } }
  })
];
