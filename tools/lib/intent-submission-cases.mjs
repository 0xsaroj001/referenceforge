import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const proof = createHash('sha256').update('ReferenceForge record').digest('hex');
const commit = '428dd8648909a321fa2c558bf01abebb17a74647';
const secClaim = 'CIK 320193 10-K 2026-11-03 ACCESSION 0000320193-26-000026';
const recentFiling = { entity: 'CIK 320193 10-K', period: '2025-01-01/2025-12-31' };
const historicalFiling = { entity: 'CIK 320193 10-K', period: '2010-01-01/2010-12-31' };
const archivedAccession = 'CIK 320193 10-K 2010-10-27 ACCESSION 0001193125-10-238044';
const archiveFile = 'https://data.sec.gov/submissions/CIK0000320193-submissions-001.json';
const historicalDocument = 'https://www.sec.gov/Archives/edgar/data/320193/000119312510238044/d10k.htm';

function checkConversion(body, usdCents, currency) {
  assert.equal(body.evidence.target_currency, currency);
  assert.equal(body.evidence.amount_usd, usdCents / 100);
  const numerator = BigInt(body.evidence.rate_ratio.numerator);
  const denominator = BigInt(body.evidence.rate_ratio.denominator);
  const product = BigInt(usdCents) * numerator;
  const floor = product / denominator;
  const cents = floor + (2n * (product % denominator) >= denominator ? 1n : 0n);
  assert.equal(body.converted_amount, Number(cents) / 100);
}

export const submissionCases = [
  ['macro', { indicator: 'unemployment rate', country: 'IN', year: 2024 }, 200, body => assert(body.rate_pct > 0)],
  ['tx', { chain: 'base', tx_hash: '0x32078297315103b71207603e5efd337e8d132358facbf7453036ee1ce5e78da6' }, 200,
    body => assert.equal(body.status, 'confirmed')],
  ['tx', { chain: 'base', tx_hash: '0xf8c61dbed6be19098f5d390311fabc5fc9814b2b0ee09ea91657391c9652ba81' }, 200,
    body => {
      assert.equal(body.status, 'confirmed');
      assert.equal(body.block_number, 53251924);
      assert.equal(body.value_eth, 0.056301);
      assert.equal(body.evidence.transferred_value_wei, '56300505007307490');
    }],
  ['tx', { chain: 'base', tx_hash: '0xfcbf679e664f439b1d83575cd77440a92c2b8969f628e7cea2850217173885ef' }, 200,
    body => {
      assert.equal(body.status, 'confirmed');
      assert.equal(body.block_number, 53251925);
      assert.equal(body.value_eth, 0.081914);
      assert.equal(body.evidence.transferred_value_wei, '81913861216990144');
    }],
  ['wallet', { chain: 'base-sepolia', address: '0x0000000000000000000000000000000000000001' }, 200,
    body => assert.equal(body.token_symbol, 'ETH')],
  ['tx', { chain: 'Ethereum Mainnet', tx_hash: '0xb7d8f7c1db7b5c58b86142b3431464cc2e91bf80376b68188f189265b97aa564' }, 200, body => {
    assert.equal(body.evidence.chain_id, '1');
    assert.equal(body.evidence.verification.sources.length, 2);
    assert.equal(body.status, 'confirmed');
    assert.equal(body.block_number, 25920000);
    assert.equal(body.value_eth, 0.001085);
    assert.equal(body.evidence.transferred_value_wei, '1085407991844352');
  }],
  ['wallet', { chain: 'Ethereum', address: 'vitalik.eth', token: 'ETH' }, 200, body => {
    assert.equal(body.chain, 'ethereum');
    assert.equal(body.token_symbol, 'ETH');
    assert.match(body.address, /^0x[0-9a-f]{40}$/);
    assert.equal(body.evidence.name_resolution.address, body.address);
    assert.equal(body.evidence.name_resolution.block_hash, body.evidence.block.hash);
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ['wallet', { chain: 'base', address: 'vitalik.eth' }, 422, 'INVALID_ADDRESS'],
  ['weather/current', { location: '39.0997,-94.5786' }, 200, body => assert(Number.isFinite(body.temperature_c))],
  ['weather/forecast', { location: '39.0997,-94.5786', window_hours: 6 }, 200, body => assert(body.temp_max_c >= body.temp_min_c)],
  ['weather/forecast', { location: '39.0997,-94.5786' }, 200, body => assert.equal(body.evidence.window.hours, 24)],
  ['weather/forecast', { location: '39.0997,-94.5786', window_hours: 145 }, 422, 'UNSUPPORTED_WINDOW'],
  ['weather/history', { location: 'Miami, FL', date: '2024-06-12' }, 200, body => assert.equal(body.precipitation_mm, 158.8)],
  ...[
    ['New York City,NY', 'New York, NY', 27.2, 17.8, 0],
    ['Chicago, IL', 'Chicago, IL', 23.9, 12.2, 0],
    ['Los Angeles, CA', 'Los Angeles, CA', 23.3, 16.1, 0],
    ['San Francisco, CA', 'San Francisco, CA', 23.3, 12.2, 0],
    ['Seattle, WA', 'Seattle, WA', 24.4, 15, 0],
    ['Phoenix, AZ', 'Phoenix, AZ', 42.8, 30, 0.8],
  ].map(([location, expectedLocation, high, low, rain]) => ['weather/history', { location, date: '2024-07-01' }, 200, body => {
    assert.deepEqual([body.location, body.temp_max_c, body.temp_min_c, body.precipitation_mm], [expectedLocation, high, low, rain]);
    assert.equal(body.evidence.sources.length, 2);
  }]),
  ['gas-price', { chain: 'base-sepolia' }, 200, body => assert(body.gas_price_gwei >= 0)],
  ['gas-price', { chain: 'Ethereum' }, 200, body => {
    assert.equal(body.chain, 'ethereum');
    assert.equal(body.evidence.verification.sources.length, 2);
    assert.equal(body.gas_price_gwei, Number((BigInt(body.evidence.price_wei) + 500n) / 1000n) / 1e6);
  }],
  ['academic-search', { query: 'Knee osteoarthritis exercise' }, 200, body => assert(body.total_matches > 0)],
  ['web-search', { query: 'Marie Curie' }, 200, body => assert(body.sources.length > 0)],
  ['news-search', { query: 'JavaScript' }, 200, body => assert(body.result_count > 0)],
  ['news-headlines', { topic: 'NASA' }, 200, body => assert(body.headlines.length > 0)],
  ['corporate-registry', { company: '923609016', jurisdiction: 'Norway' }, 200, body => assert.equal(body.legal_name, 'EQUINOR ASA')],
  ['regulatory-filings', recentFiling, 200, body => assert.equal(body.filing_count, 1)],
  ['regulatory-filings', historicalFiling, 200, body => {
    assert.equal(body.filing_count, 1);
    assert.deepEqual(body.urls, [historicalDocument]);
    assert(body.evidence.sources.some(source => source.source_url === archiveFile));
  }],
  ['regulatory-filings', { entity: 'CIK 789019 10-K', period: '2003-01-01/2003-12-31' }, 200, body => {
    assert.equal(body.filing_count, 1);
    assert.deepEqual(body.filings, ['10-K — 2003-09-05 — 0001193125-03-045632']);
    assert(body.evidence.sources.some(source => source.source_url.endsWith('/CIK0000789019-submissions-002.json')));
  }],
  ['dns-record', { name: 'example.com', record_type: 'A' }, 200, body => assert.equal(body.has_record, true)],
  ['cve', { cve_id: 'CVE-2024-3094' }, 200, body => assert.equal(body.cvss_score, 10)],
  ['protocol-tvl', { protocol: 'aave-v3' }, 200, body => assert(body.tvl_usd > 0)],
  ['supply-yield', { project: 'aave-v3', symbol: 'USDC', chain: 'Ethereum' }, 200, body => assert(body.supply_apy >= 0)],
  ['research-query', { question: 'What does the research say about knee osteoarthritis?' }, 200, body => assert(body.source_count > 0)],
  ['fact-check', { claim: 'SEC CIK 320193 filed Form 10-K between 2025-01-01 and 2025-12-31' }, 200, body => assert.equal(body.verdict, 'True')],
  ['fact-check', { claim: 'SEC CIK 320193 filed Form 10-K between 2010-01-01 and 2010-12-31' }, 200, body => {
    assert.equal(body.verdict, 'True');
    assert(body.sources.includes(historicalDocument));
  }],
  ['fact-check', { claim: 'SEC CIK 320193 filed Form 10-K between 2010-10-01 and 2010-10-20' }, 200, body => {
    assert.equal(body.verdict, 'False');
    assert(body.sources.includes(archiveFile));
  }],
  ['sla-compliance', { service: 'api', period: 'api|2026-10-01/2026-10-02|60|99.9' }, 200, body => {
    assert.equal(body.uptime_pct, 99.930556);
    assert.equal(body.compliant, true);
  }],
  ['sla-compliance', { service: 'api', period: 'wrong|2026-10-01/2026-10-02|60|99.9' }, 422, 'INVALID_SLA_PERIOD'],
  ['document-integrity', { document: 'sha256:' + proof + '|ReferenceForge record' }, 200, body => assert.equal(body.authentic, true)],
  ['document-integrity', { document: 'sha256:' + proof + '|ReferenceForge record ' }, 200, body => assert.equal(body.authentic, false)],
  ['classify-rules', { text: 'Invoice number needed', categories: 'billing:invoice;shipping:parcel' }, 200,
    body => assert.equal(body.category, 'billing')],
  ['classify-rules', { text: 'Invoice for parcel', categories: 'billing:invoice;shipping:parcel' }, 422, 'AMBIGUOUS_CLASSIFICATION'],
  ['evaluate-json-output', { task: 'json_keys:title,summary', output: '{"title":"Example","summary":"Test"}' }, 200,
    body => assert.equal(body.score, 10)],
  ['evaluate-json-output', { task: 'json_keys:title,summary', output: '{}' }, 200, body => assert.equal(body.rating, 'Fails')],
  ['ticket-resolution', { ticket: 'RF-1|closed|confirmed|Added the missing receipt' }, 200, body => assert.equal(body.resolved, true)],
  ['ticket-resolution', { ticket: 'RF-1|closed|unconfirmed|Added the missing receipt' }, 200, body => assert.equal(body.resolved, false)],
  ['audit-deadlines', { contract: 'RF-1|2026-10-07|D1:2026-10-02:2026-10-02;D2:2026-10-04:pending' }, 200,
    body => assert.equal(body.verdict, 'Partially compliant')],
  ['audit-deadlines', { contract: 'RF-1|2026-10-07|D1:2026-10-02:2026-10-09' }, 422, 'INVALID_OBLIGATIONS'],
  ['business-registry-enrichment', { company: 'NO 923609016' }, 200, body => {
    assert.equal(body.company, 'EQUINOR ASA');
    assert(body.employee_count > 0);
  }],
  ['business-registry-enrichment', { company: 'US 923609016' }, 422, 'UNSUPPORTED_JURISDICTION'],
  ['vulnerability-priority', { cve_id: 'CVE-2024-3094' }, 200, body => {
    assert.equal(body.cvss_base_score, 10);
    assert.equal(typeof body.evidence.listed_in_cisa_kev, 'boolean');
  }],
  ['vulnerability-priority', { cve_id: 'N/A' }, 422, 'INVALID_CVE_ID'],
  ['verify-sec-filing', { content: secClaim }, 200, body => assert.equal(body.verdict, 'Verified')],
  ['verify-sec-filing', { content: secClaim.replace('000026', '999999') }, 200, body => assert.equal(body.verdict, 'False')],
  ['verify-sec-filing', { content: archivedAccession }, 200, body => {
    assert.equal(body.verdict, 'Verified');
    assert(body.evidence.includes(historicalDocument));
  }],
  ['verify-sec-filing', { content: archivedAccession.replace('238044', '238045') }, 200, body => {
    assert.equal(body.verdict, 'False');
    assert(body.evidence.includes(archiveFile));
  }],
  ['nhl-game-result', { game: 'NHL 2023030417' }, 200, body => {
    assert.equal(body.winner, 'FLA');
    assert.equal(body.home_score, 2);
    assert.equal(body.away_score, 1);
  }],
  ['nhl-game-result', { game: 'NHL Edmonton Oilers vs Florida Panthers on 2024-06-24' }, 200, body => {
    assert.deepEqual([body.winner, body.home_team, body.away_team, body.home_score, body.away_score, body.date],
      ['Florida Panthers', 'Florida Panthers', 'Edmonton Oilers', 2, 1, '2024-06-24']);
    assert.equal(body.evidence.game_id, '2023030417');
    assert.equal(body.evidence.sources.length, 2);
  }],
  ['nhl-game-result', { game: '2024-11-16 St Louis Blues at Boston Bruins' }, 200, body => {
    assert.deepEqual([body.winner, body.home_score, body.away_score, body.evidence.game_id], ['St. Louis Blues', 2, 3, '2024020272']);
  }],
  ['nhl-game-result', { game: 'EDM vs FLA 2024-06-25' }, 422, 'NHL_MATCHUP_NOT_FOUND'],
  ['nhl-game-result', { game: 'TBD' }, 422, 'UNSUPPORTED_GAME_ID'],
  ['nhl-winner-condition', { event: 'NHL 2023030417 winner EDM' }, 200, body => assert.equal(body.resolved_yes, false)],
  ['nhl-winner-condition', { event: 'NHL 2023030417 winner BOS' }, 422, 'TEAM_NOT_IN_GAME'],
  ['mbta-disruption', { route_or_flight: 'MBTA Red' }, 200, body => assert.equal(typeof body.disrupted, 'boolean')],
  ['mbta-disruption', { route_or_flight: 'BA 107' }, 422, 'UNSUPPORTED_TRANSIT_ROUTE'],
  ['usgs-water-observation', { sensor: 'USGS-01646500', metric: 'gage height' }, 200, body => assert.equal(body.unit, 'ft')],
  ['usgs-water-observation', { sensor: 'USGS-01646500', metric: 'sediment' }, 422, 'UNSUPPORTED_WATER_SENSOR'],
  ['london-driving-baseline', { origin: 'Charing Cross', destination: 'Buckingham Palace' }, 200, body => assert.equal(body.duration, 279.3)],
  ['london-driving-baseline', { origin: 'Wembley', destination: 'Southwark' }, 422, 'UNSUPPORTED_LANDMARK_ROUTE'],
  ['apple-standard-returns', { retailer: 'Apple US standard' }, 200, body => assert.equal(body.return_window_days, 14)],
  ['apple-standard-returns', { retailer: 'Apple India' }, 422, 'UNSUPPORTED_RETURN_POLICY'],
  ['ethereum-token-holders', { token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', chain: 'ethereum' }, 200,
    body => assert(body.holders_count > 0)],
  ['ethereum-token-holders', { token: 'UNVERIFIED', chain: 'ethereum' }, 422, 'UNSUPPORTED_TOKEN_SCOPE'],
  ['public-ci-patch', { patch: 'nodejs/node#43926103794@' + commit }, 200, body => assert.equal(body.conclusion, 'success')],
  ['public-ci-patch', { patch: 'nodejs/node#43926103794@' + '0'.repeat(40) }, 422, 'CI_COMMIT_MISMATCH'],
  ['public-ci-regression', { change: 'nodejs/node#43855966888..43857804184' }, 200, body => assert.equal(body.regression_found, false)],
  ['public-ci-regression', { change: 'nodejs/node#43857804184..43855966888' }, 422, 'CI_BASELINE_NOT_COMPARABLE'],
  ['telegraph-docs-answer', { question: 'How do I update my miner?' }, 200, body => assert(body.answer.includes('updateMiner'))],
  ['telegraph-docs-answer', { question: 'Who won the World Cup?' }, 422, 'UNSUPPORTED_DOC_QUESTION'],
  ['pubmed-evidence-map', { question: 'Evidence map: knee osteoarthritis' }, 200,
    body => assert(body.source_count > 0 && body.answer.includes('systematic reviews'))],
  ['pubmed-evidence-map', { question: 'Choose my treatment for me' }, 422, 'UNSUPPORTED_SYNTHESIS_TOPIC'],
  ['translate-transaction-status', { text: 'order shipped', target_language: 'fr' }, 200,
    body => assert.equal(body.translation, 'Commande expédiée')],
  ['translate-transaction-status', { text: 'order shipped', target_language: 'de' }, 422, 'UNSUPPORTED_TARGET_LANGUAGE'],
  ['localized-transaction-notice', { prompt: 'paid|RF-1', target: 'es' }, 200,
    body => assert.equal(body.text, 'Se ha pagado la factura RF-1.')],
  ['localized-transaction-notice', { prompt: 'write a story', target: 'es' }, 422, 'UNSUPPORTED_NOTICE'],
  ['localized-transaction-notice', { prompt: 'The invoice AP-17 has been paid.', target: 'fr-CA' }, 200,
    body => assert.equal(body.brief, 'La facture a été payée. Référence AP-17.')],
  ['localized-transaction-notice', { prompt: 'The invoice AP-17 was unpaid.', target: 'fr' }, 422, 'UNSUPPORTED_NOTICE'],
  ['fx-usd-eur-mid', { currency: 'EUR' }, 200, body => assert(body.rate > 0.1 && body.rate < 5)],
  ['fx-usd-eur-mid', { currency: 'GBP' }, 422, 'UNSUPPORTED_FX_CURRENCY'],
  ['fx-usd-cad-mid', { currency: 'CAD' }, 200, body => assert(body.rate > 0.1 && body.rate < 5)],
  ['fx-usd-cad-mid', { currency: 'USD' }, 422, 'UNSUPPORTED_FX_CURRENCY'],
  ['fx-convert-usd', { from_currency: 'USD', to_currency: 'EUR', amount: 100 }, 200,
    body => checkConversion(body, 10000, 'EUR')],
  ['fx-convert-usd', { from_currency: 'USD', to_currency: 'EUR' }, 200,
    body => checkConversion(body, 100, 'EUR')],
  ['fx-convert-usd', { from_currency: 'USD', to_currency: 'CAD', amount: '8090.93' }, 200,
    body => checkConversion(body, 809093, 'CAD')],
  ['fx-convert-usd', { from_currency: 'USD', to_currency: 'CAD', amount: 0 }, 422, 'CANONICAL_RANGE_REFUSAL'],
  ['fx-convert-usd', { from_currency: 'XAU', to_currency: 'EUR', amount: 100 }, 422, 'UNSUPPORTED_FX_CONVERSION']
];
