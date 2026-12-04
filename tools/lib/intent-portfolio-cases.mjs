import assert from 'node:assert/strict';

const carrier = 'FedEx Home Delivery';
const loanTask = 'Compare US bank prime loan rate with Freddie Mac 30-year fixed mortgage average';
const allocation = 'Allocate USD 12.34 across 3 equal invoices';
const payment = 'Verify payment INV-42 USD 120.50';

export const portfolioCases = [
  ['macro', { indicator: 'unemployment rate', country: 'IN' }, 200, body => {
    assert(body.rate_pct > 0);
    assert(Number.isInteger(body.evidence.observation_year));
  }],
  ['corporate-registry', { company: 'Apple Inc. (LEI HWUPKR0MPOU8FGXBT394)', jurisdiction: 'US' }, 200, body => {
    assert.deepEqual([body.legal_name, body.active, body.jurisdiction], ['Apple Inc.', true, 'US-CA']);
    assert.equal(body.evidence.local_registration_id, '806592');
  }],
  ['corporate-registry', { company: 'APL (UK) LIMITED (LEI 984500D5944FF98FC588)', jurisdiction: 'UK' }, 200, body => {
    assert.deepEqual([body.legal_name, body.active, body.evidence.lei_registration_status], ['APL (UK) LIMITED', false, 'RETIRED']);
  }],
  ['fact-check', { claim: 'Apple Inc. (LEI HWUPKR0MPOU8FGXBT394) is inactive in US-CA.' }, 200, body => {
    assert.equal(body.verdict, 'False');
    assert(body.sources.some(url => url.includes('api.gleif.org/api/v1/lei-records/HWUPKR0MPOU8FGXBT394')));
  }],
  ['nhl-winner-condition', { event: 'Argentina won the 2022 FIFA World Cup final' }, 200, body => {
    assert.deepEqual([body.winner, body.resolved_yes], ['Argentina', true]);
  }],
  ['nhl-winner-condition', { event: 'France won the 2022 FIFA World Cup final' }, 200, body => {
    assert.deepEqual([body.winner, body.resolved_yes], ['Argentina', false]);
  }],
  ['published-loan-benchmark', { rate: 'US bank prime loan rate' }, 200, body => {
    assert.equal(body.evidence.series, 'DPRIME');
    assert(body.rate_pct > 0 && /^\d{4}-\d\d-\d\d$/.test(body.evidence.observed_on));
  }],
  ['published-loan-benchmark', { rate: 'the Freddie Mac 30-year fixed mortgage average (latest weekly PMMS)' }, 200, body => {
    assert.equal(body.evidence.series, 'MORTGAGE30US');
    assert(body.rate_pct > 0);
  }],
  ['published-loan-benchmark', { rate: 'Freddie Mac 15-year fixed-rate mortgage average' }, 200, body => {
    assert.equal(body.evidence.series, 'MORTGAGE15US');
    assert(body.rate_pct > 0 && /^\d{4}-\d\d-\d\d$/.test(body.evidence.observed_on));
    assert(body.evidence.sources[0].source_url.includes('id=MORTGAGE15US'));
  }],
  ['published-loan-benchmark', { rate: 'Personalized mortgage rate' }, 422, 'UNSUPPORTED_BENCHMARK'],
  ['compare-loan-benchmarks', { task: loanTask }, 200, body => {
    assert.equal(body.status, 'completed');
    assert.equal(body.sources.length, 2);
    assert(body.sources.some(source => source === 'https://www.federalreserve.gov/releases/h15/' || source.includes('DPRIME')));
    assert(body.sources.some(source => source.includes('MORTGAGE30US')));
  }],
  ['compare-loan-benchmarks', { task: 'Apply for a mortgage' }, 422, 'UNSUPPORTED_AGENT_TASK'],
  ['fedex-residential-coverage', { carrier, area: 'CA' }, 200, body => assert.equal(body.serviceable, true)],
  ['fedex-residential-coverage', { carrier: 'FedEx Ground', area: 'IL' }, 200, body => {
    assert.deepEqual([body.carrier, body.area, body.serviceable], ['FedEx Ground', 'IL', true]);
    assert(body.evidence.sources.some(source => source.source_url.startsWith('https://developer.fedex.com/')));
  }],
  ['fedex-residential-coverage', { carrier, area: 'AU' }, 422, 'UNSUPPORTED_CARRIER_AREA'],
  ['fedex-residential-window', { carrier, route: 'CA to NY' }, 200, body => {
    assert.deepEqual([body.transit_days_min, body.transit_days_max, body.is_estimate], [1, 5, true]);
    assert.equal(body.evidence.transit_day_basis, 'business_days');
  }],
  ['fedex-residential-window', { carrier, route: 'California to Alaska' }, 200, body => {
    assert.deepEqual([body.route, body.transit_days_min, body.transit_days_max], ['CA to AK', 3, 7]);
  }],
  ['fedex-residential-window', { carrier: 'FedEx Ground', route: 'Hawaii to Washington' }, 200, body => {
    assert.deepEqual([body.route, body.transit_days_min, body.transit_days_max], ['HI to WA', 3, 7]);
  }],
  ['fedex-residential-window', { carrier, route: 'UK to FR' }, 422, 'UNSUPPORTED_DELIVERY_ROUTE'],
  ['fedex-residential-window', { carrier: 'FedEx Ground', route: 'IL to WA' }, 200, body => {
    assert.deepEqual([body.transit_days_min, body.transit_days_max, body.is_estimate], [1, 5, true]);
  }],
  ...[
    ['FedEx 2Day', 'CA to NY', 2, 'FEDEX_2_DAY'],
    ['FedEx 2Day A.M.', 'CO to VA', 2, 'FEDEX_2_DAY_AM'],
    ['FedEx Express Saver', 'OR to NJ', 3, 'FEDEX_EXPRESS_SAVER']
  ].map(([carrier, route, days, code]) => ['fedex-residential-window', { carrier, route }, 200, body => {
    assert.deepEqual([body.carrier, body.transit_days_min, body.transit_days_max, body.is_estimate], [carrier, days, days, true]);
    assert.equal(body.evidence.service_code, code);
  }]),
  ['fedex-residential-window', { carrier: 'FedEx 2Day A.M.', route: 'CA to HI' }, 422, 'UNSUPPORTED_DELIVERY_ROUTE'],
  ['fedex-residential-window', { carrier: 'FedEx', route: 'IL to WA' }, 422, 'UNSUPPORTED_CARRIER_SERVICE'],
  ['amtrak-flex-fare', { fare: 'Amtrak Flex before departure' }, 200, body => {
    assert.equal(body.refundable, true);
    assert.equal(body.change_fee, 0);
  }],
  ['amtrak-flex-fare', { fare: 'Amtrak Flex after departure' }, 422, 'UNSUPPORTED_FARE_RULE'],
  ['caiso-day-ahead-lmp', { node_or_zone: 'NP15', interval_start: '2026-09-13T14:00:00Z' }, 200, body => {
    assert.equal(body.lmp_usd_per_mwh, 38.09459);
    assert.equal(body.node_or_zone, 'TH_NP15_GEN-APND');
    assert.equal(body.interval_start, '2026-09-13T14:00:00Z');
  }],
  ['caiso-day-ahead-lmp', { node_or_zone: 'NP15', interval_start: '2026-09-13T14:30:00Z' }, 422, 'INVALID_SETTLEMENT_INTERVAL'],
  ['ethereum-eth-usdc-route', { pair: 'ETH/USDC' }, 200, body => {
    assert.equal(body.evidence.quotes.length, 2);
    assert.equal(body.amount_out, Math.max(...body.evidence.quotes.map(quote => quote.amount_out)));
  }],
  ['ethereum-eth-usdc-route', { pair: 'ETH/BTC' }, 422, 'UNSUPPORTED_SWAP_PAIR'],
  ['verified-crypto-cap', { asset: 'BTC' }, 200, body => {
    assert.equal(body.asset, 'BTC');
    assert(Math.abs(body.evidence.corroborating_spot_usd / body.evidence.reported_price_usd - 1) <= 0.04);
  }],
  ['verified-crypto-cap', { asset: 'AAPL' }, 422, 'UNSUPPORTED_ASSET'],
  ['allocate-invoice-total', { task: allocation }, 200, body => {
    assert.equal(body.status, 'completed');
    assert.deepEqual(body.evidence.allocations, ['4.12', '4.11', '4.11']);
  }],
  ['allocate-invoice-total', { task: 'Allocate USD 10.00 across 1 equal invoices' }, 422, 'UNSUPPORTED_ALLOCATION'],
  ['verify-payment-result', { task: payment, result: 'INV-42|USD|120.50|settled' }, 200, body => {
    assert.equal(body.verdict, 'satisfies');
    assert.equal(body.score, 10);
  }],
  ['verify-payment-result', { task: payment, result: 'INV-42|USD|120.50|pending' }, 200, body => {
    assert.equal(body.verdict, 'partially_satisfies');
    assert.equal(body.score, 7);
  }],
  ['verify-payment-result', { task: payment, result: 'INV-43|USD|120.50|settled' }, 200, body => assert.equal(body.verdict, 'fails')],
  ['verify-payment-result', { task: payment, result: 'It was probably paid' }, 422, 'INVALID_PAYMENT_RESULT'],
  ['grounded-chat', { message: 'Fact check: SEC CIK 320193 filed Form 10-K between 2025-01-01 and 2025-12-31' }, 200, body => {
    assert.match(body.reply, /^True\./);
    assert(body.reply.includes('https://data.sec.gov/submissions/CIK0000320193.json'));
    assert.equal(body.evidence.mode, 'fact_check');
  }],
  ['grounded-chat', { message: 'Fact check: Apple Inc. (LEI HWUPKR0MPOU8FGXBT394) is active in US-CA.' }, 200, body => {
    assert.match(body.reply, /^True\./);
    assert(body.reply.includes('https://api.gleif.org/api/v1/lei-records/HWUPKR0MPOU8FGXBT394'));
  }],
  ['grounded-chat', { message: 'Predict next week’s lottery numbers' }, 422, 'UNSUPPORTED_GROUNDED_CHAT']
];
