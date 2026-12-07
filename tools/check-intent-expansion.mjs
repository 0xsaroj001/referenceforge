import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { boundedText } from '../src/onchain/rpc.mjs';
import { ETHEREUM_USDT, USDC_CONTRACTS } from '../src/onchain/input.mjs';
import { latestPortfolioPaths, submissionExpansion } from '../src/intent-expansion.mjs';
import { expansionDescriptor, expansionYaml, COMPACT_PORTFOLIO_YAML_PATH, EXPANSION_ORIGIN, EXPANSION_YAML_PATH, PORTFOLIO_YAML_PATH } from './render-intent-expansion.mjs';
import { submissionCases } from './lib/intent-submission-cases.mjs';
import { portfolioCases } from './lib/intent-portfolio-cases.mjs';
import { nextPortfolioCases } from './lib/intent-next-portfolio-cases.mjs';
import { bytesHash } from './lib/v2-validation.mjs';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
assert(args.every(arg => ['--hosted', '--portfolio', '--compact', '--additions-only', '--latest-only', '--coverage-only'].includes(arg)),
  'Use optional --hosted, --portfolio, --compact, --additions-only, --latest-only, --coverage-only');
const hosted = args.includes('--hosted');
const portfolio = args.includes('--portfolio');
const compact = args.includes('--compact');
const additionsOnly = args.includes('--additions-only');
const latestOnly = args.includes('--latest-only');
const coverageOnly = args.includes('--coverage-only');
assert((!additionsOnly && !latestOnly && !coverageOnly) || portfolio, 'Subset checks require --portfolio');
assert(!compact || portfolio, '--compact requires --portfolio');
assert([additionsOnly, latestOnly, coverageOnly].filter(Boolean).length <= 1, 'Choose one subset');
const output = resolve(root, portfolio ? 'reports/provider-portfolio' : 'reports/provider-submission');
const descriptorRoute = compact ? COMPACT_PORTFOLIO_YAML_PATH : portfolio ? PORTFOLIO_YAML_PATH : EXPANSION_YAML_PATH;
const origin = hosted ? EXPANSION_ORIGIN : 'http://127.0.0.1:18088';
const descriptor = expansionDescriptor(undefined, { portfolio });
const yaml = expansionYaml({ portfolio, compact });
const endpointDetails = new Map(descriptor.endpoints.map(endpoint => [endpoint.path, endpoint]));
const registry = 'https://devnode.telegraphprotocol.com/engine/v1/intents/';
const endpoints = new Map(submissionExpansion({ portfolio }).endpoints.map(endpoint => [endpoint.intent, endpoint]));
const paths = new Map(descriptor.endpoints.map(endpoint => [endpoint.path, endpoint.intents[0]]));
const registeredPaths = new Set(expansionDescriptor().endpoints.map(endpoint => endpoint.path));
const latestPaths = new Set(latestPortfolioPaths);
const pool = '0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc';
const opTx = '0x5bb2783a95575ea5f843ed35a1061f8e7805732ca4741ce42f8a490dcd146f3e';
const opWallet = '0x4200000000000000000000000000000000000006';
const arbTx = '0x0f06c1c865235173e9989c4f8e9c8a83dfae0cdc816c538ddbfe97acabbf790e';
const coverageCases = [
  ...[
    ['DAI', '0x6b175474e89094c44da98b954eedeac495271d0f'],
    ['LINK', '0x514910771af9ca656af840dff83e8264ecf986ca']
  ].map(([token, contract]) => ['wallet', {
    chain: 'eip155:1', token, address: '0x000000000000000000000000000000000000dead'
  }, 200, body => {
    assert.deepEqual([body.token_symbol, body.evidence.token, body.evidence.token_decimals], [token, contract, '18']);
    const raw = BigInt(body.evidence.value_raw);
    assert(raw > 0n);
    assert.equal(body.balance, Number((raw + 500_000_000_000n) / 1_000_000_000_000n) / 1e6);
    assert.equal(body.evidence.verification.sources.length, 2);
  }]),
  ['wallet', { chain: 'base', address: opWallet, token: 'DAI' }, 422, 'UNSUPPORTED_TOKEN_SYMBOL'],
  ['wallet', { chain: 'arbitrum', address: opWallet, token: 'LINK' }, 422, 'UNSUPPORTED_TOKEN_SYMBOL'],
  ...[
    ['NP15', '2026-09-13T14:00:00.000Z', '2026-09-13T14:00:00Z', 38.09459],
    ['SP15', '2026-11-27T14:00:00.000000000-08:00', '2026-11-27T22:00:00Z', 0.0854],
    ['ZP26', '2026-11-26T08:00-08:00', '2026-11-26T16:00:00Z', 12.28082]
  ].map(([node_or_zone, interval_start, expectedTime, expectedPrice]) =>
    ['caiso-day-ahead-lmp', { node_or_zone, interval_start }, 200, body => {
      assert.deepEqual([body.interval_start, body.lmp_usd_per_mwh], [expectedTime, expectedPrice]);
      assert.equal(body.node_or_zone, `TH_${node_or_zone}_GEN-APND`);
      assert.equal(new URL(body.evidence.sources[0].source_url).searchParams.get('market_run_id'), 'DAM');
    }]),
  ['caiso-day-ahead-lmp', { node_or_zone: 'NP15', interval_start: '2026-09-13T14:00:00.000000001Z' },
    422, 'INVALID_SETTLEMENT_INTERVAL'],
  ['caiso-day-ahead-lmp', { node_or_zone: 'NP15', interval_start: '2026-09-13T14:00' },
    422, 'INVALID_SETTLEMENT_INTERVAL'],
  ['caiso-day-ahead-lmp', { node_or_zone: 'NP15', interval_start: '2026-09-13T24:00Z' },
    422, 'INVALID_SETTLEMENT_INTERVAL'],
  ...[['Polygon PoS', 'polygon'], ['eip155:56', 'bsc']].map(([chain, expected]) =>
    ['gas-price', { chain }, 200, body => {
      assert.equal(body.chain, expected);
      assert(body.gas_price_gwei > 0);
      assert.equal(body.gas_price_gwei, Number((BigInt(body.evidence.price_wei) + 500n) / 1000n) / 1e6);
      assert.equal(new Set(body.evidence.verification.sources.map(source => source.operator)).size, 2);
    }]),
  ['gas-price', { chain: 'Polygon Amoy' }, 422, 'UNSUPPORTED_CHAIN'],
  ['gas-price', { chain: 'eip155:97' }, 422, 'UNSUPPORTED_CHAIN'],
  ['telegraph-docs-answer', { question: 'How do I register a miner on Telegraph?' }, 200, body => {
    assert.match(body.answer, /Anjoman Earn.*wallet.*YAML.*registration ID/);
    assert.deepEqual(body.sources, ['https://anjoman.ai/docs/miners/miner-registration']);
  }],
  ['telegraph-docs-answer', { question: 'What is Anjoman?' }, 200, body => {
    assert.match(body.answer, /interface for using Telegraph/);
    assert.deepEqual(body.sources, ['https://anjoman.ai/docs/introduction']);
  }],
  ['telegraph-docs-answer', { question: 'What can you do?' }, 200, body => {
    assert.match(body.answer, /Intent.*routes the request to a provider/);
    assert.deepEqual(body.sources, ['https://anjoman.ai/docs/protocol/how-it-works']);
  }],
  ['telegraph-docs-answer', { question: 'What is the price of MACHINA right now?' }, 422, 'UNSUPPORTED_DOC_QUESTION'],
  ...[
    ['ethereum', '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'],
    ['base', '0xcdac0d6c6c59727a65f871236188350531885c43', '0x4200000000000000000000000000000000000006'],
    ['OP Mainnet', '0x85149247691df622eaf1a8bd0cafd40bc45154a9', '0x4200000000000000000000000000000000000006'],
    ['eip155:42161', '0xc31e54c7a869b9fcbecc14363cf510d1c41fa443', '0x82af49447d8a07e3bd95bd0d56f35241523fbab1']
  ].map(([chain, address, contract]) => ['wallet', { chain, address, token: 'WETH' }, 200, body => {
    assert.equal(body.token_symbol, 'WETH');
    assert.equal(body.evidence.token, contract);
    assert.equal(body.evidence.token_decimals, '18');
    assert.equal(body.evidence.verification.sources.length, 2);
    assert.equal(body.balance, Number((BigInt(body.evidence.value_raw) + 500_000_000_000n) / 1_000_000_000_000n) / 1e6);
  }]),
  ['wallet', { chain: 'base-sepolia', address: opWallet, token: 'WETH' }, 422, 'UNSUPPORTED_TOKEN_SYMBOL'],
  ['grounded-chat', { message: 'What is the title of DOI 10.1145/363347.363387?' }, 200, body => {
    assert.match(body.reply, /Regular expression search algorithm/);
    assert.equal(body.evidence.doi, '10.1145/363347.363387');
    assert(body.evidence.sources[0].source_url.startsWith('https://api.crossref.org/works/'));
  }],
  ['grounded-chat', { message: 'Which paper has DOI 10.1145/365230.365257?' }, 200, body => {
    assert.equal(body.brief, 'The title is “The next 700 programming languages”.');
    assert.equal(body.evidence.doi, '10.1145/365230.365257');
  }],
  ['grounded-chat', { message: 'What is the title for DOI 10.1145/referenceforge-missing-123?' }, 422, 'NO_MATCHING_SOURCE_RECORDS'],
  ['grounded-chat', { message: 'Summarize the findings of DOI 10.1145/363347.363387.' }, 422, 'UNSUPPORTED_GROUNDED_CHAT'],
  ['business-registry-enrichment', { company: 'Equinor ASA' }, 200, body => {
    assert.deepEqual([body.company, body.domain, body.evidence.organization_number], ['EQUINOR ASA', 'www.equinor.com', '923609016']);
    assert(Number.isSafeInteger(body.employee_count));
    assert.equal(body.evidence.sources.length, 2);
  }],
  ['business-registry-enrichment', { company: 'DNB BANK ASA' }, 200, body => {
    assert.deepEqual([body.company, body.domain, body.evidence.organization_number], ['DNB BANK ASA', 'www.dnb.no', '984851006']);
    assert(Number.isSafeInteger(body.employee_count));
    assert.equal(body.evidence.sources.length, 2);
  }],
  ['business-registry-enrichment', { company: 'Equinor AS' }, 422, 'REGISTRY_NAME_NOT_FOUND'],
  ['business-registry-enrichment', { company: 'equinor.com' }, 422, 'UNSUPPORTED_JURISDICTION'],
  ['weather/history', { location: 'Seattle, Washington', date: '2024-07-01' }, 200, body => {
    assert.deepEqual([body.location, body.temp_max_c, body.temp_min_c, body.precipitation_mm], ['Seattle, WA', 24.4, 15, 0]);
    assert.equal(body.evidence.sources.length, 2);
  }],
  ['weather/history', { location: 'Miami Florida', date: '2024-06-12' }, 200, body => {
    assert.equal(body.location, 'Miami, FL');
    assert.equal(body.precipitation_mm, 158.8);
    assert.equal(body.evidence.sources.length, 2);
  }],
  ['weather/history', { location: 'Seattle, Oregon', date: '2024-07-01' }, 422, 'UNSUPPORTED_LOCATION'],
  ['nws-storm-alert', { location: 'Seattle, WA', window_hours: 12 }, 200, body => {
    assert.equal(body.location, '47.6193,-122.3515');
    assert.equal(body.evidence.location_resolution.state, 'WA');
    assert.equal(new URL(body.evidence.sources[0].source_url).searchParams.get('point'), body.location);
  }],
  ['nws-storm-alert', { location: 'Portland', window_hours: 12 }, 422, 'AMBIGUOUS_PLACE'],
  ...[
    ['Aave V3', 'USDC', 'Base', '7e0661bf-8cf3-45e6-9424-31916d4c7b84'],
    ['aave-v3', 'USDC', 'Arbitrum One', 'd9fa8e14-0447-4207-9ae8-7810199dfa1f'],
    ['aave-v3', 'USDT', 'Ethereum', 'f981a304-bb6c-45b8-b0c5-fd2f515ad23a'],
    ['aave-v3', 'WETH', 'eip155:1', 'e880e828-ca59-4ec6-8d4f-27182a4dc23d']
  ].map(([project, symbol, chain, pool]) => ['supply-yield', { project, symbol, chain }, 200, body => {
    assert.equal(body.evidence.pool_id, pool);
    assert.equal(body.evidence.asset, symbol);
    assert.equal(body.supply_apy, Number((body.evidence.source_base_apy_percent * 100).toFixed(6)));
    assert.match(body.evidence.underlying_token, /^0x[0-9a-f]{40}$/);
    assert.equal(body.evidence.sources[0].source_url, 'https://yields.llama.fi/chart/' + pool);
  }]),
  ['supply-yield', { project: 'aave-v3', symbol: 'USDC.e', chain: 'Arbitrum One' }, 422, 'UNSUPPORTED_POOL'],
  ...[
    ['The delivery was excellent, but customer support was rude.', 'Mixed', 0],
    ['I loved the product.', 'Positive', 1],
    ['Our checkout was not helpful.', 'Negative', -1],
    ['The packaging wasn’t bad.', 'Positive', 1],
    ['The service was neutral.', 'Neutral', 0]
  ].map(([text, label, score]) => ['support-feedback-sentiment', { text }, 200, body =>
    assert.deepEqual([body.sentiment, body.score], [label, score])]),
  ['support-feedback-sentiment', { text: 'The delivery is on Tuesday.' }, 422, 'UNSUPPORTED_FEEDBACK'],
  ['record-extraction', { content: 'merchant,total,invoice number\r\n"Oak, Inc.",19.950,RM-20', fields: '["merchant","total","invoice number"]' }, 200, body => {
    assert.deepEqual(body.entities, ['merchant: Oak, Inc.', 'total: 19.950', 'invoice number: RM-20']);
  }],
  ['record-extraction', { content: 'invoice number,invoice_number\nRM-20,RM-21', fields: 'invoice_number' }, 422, 'INVALID_EXTRACTION_RECORD'],
  ['record-extraction', { content: 'merchant,total\n"Oak, Inc."', fields: 'merchant' }, 422, 'INVALID_EXTRACTION_RECORD'],
  ['ethereum-token-supply', { token: 'eip155:1:0x514910771af9ca656af840dff83e8264ecf986ca' }, 200, body => {
    assert.equal(body.total_supply, 1_000_000_000);
    assert.equal(body.evidence.decimals, 18);
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ['tx', { chain: 'optimism', tx_hash: '0x91f762393442ac507c6852211b62445d82c9b58bae34726ecef2f10b4156f027' }, 200, body => {
    assert.deepEqual([body.status, body.block_number, body.value_eth], ['confirmed', 117387812, 0]);
    assert.equal(body.evidence.transaction.deposit_kind, 'op_stack_deposit');
    assert.equal(body.evidence.transaction.deposit_source_hash, '0x0c1cb38e99dbc9cbfab3bb80863380b0905290b37eb3d6ab18dc01c1f3e75f93');
    assert.equal(body.evidence.fees.total_fee_wei, '0');
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ['research-query', { question: 'What does the research say about physical exercise and sleep quality among older adults?' }, 200, body => {
    assert.equal(body.evidence.search_mode, 'all_concepts');
    assert(body.source_count > 0);
    assert(body.sources.every(url => /^https:\/\/(?:europepmc\.org\/article\/MED\/|pubmed\.ncbi\.nlm\.nih\.gov\/)\d+\/?$/.test(url)));
  }],
  ['research-query', { question: 'Will Sairopa B.V. trial NCT05856981 complete phase 1?' }, 200,
    body => assert.match(body.answer, /Uncertain.*phase 1.*NCT05856981/s)],
  ['grounded-chat', { message: 'Will NCT04280705 complete phase 3?' }, 200, body => {
    assert.equal(body.verdict, 'Likely');
    assert.match(body.reply, /already recorded as completed/);
  }],
  ['research-query', { question: 'Will NCT05856981 complete phase 3?' }, 422, 'TRIAL_PHASE_MISMATCH'],
  ...['CVE-2025-55182','CVE-2025-32433'].map(cve_id => ['vulnerability-priority', { cve_id }, 200, body => {
    assert.equal(body.cvss_base_score, 10);
    assert.equal(body.evidence.score_authority, 'CNA');
    assert(body.evidence.sources.some(row => row.source_url === 'https://cveawg.mitre.org/api/cve/' + cve_id));
  }]),
  ...[['USDC','ethereum',USDC_CONTRACTS.ethereum],['USDT','eip155:1',ETHEREUM_USDT],['USDC','base',USDC_CONTRACTS.base]].map(
    ([token, chain, address]) => ['ethereum-token-holders',{token, chain},200, body => {
      assert.equal(body.token, address);
      assert.equal(body.token_symbol, token);
      assert(body.holders_count > 0);
    }]),
  ...[['0x9a2aee2a983017792b061ed8674c2b3bc330d1dfd4e7681ab396a250932de054',38000000],
    ['0x9252815524ac55d6c20997ba701dc0dff63af62706af6a8d3d1c9138bd88fd49',39000000]].map(([tx_hash, block]) =>
    ['tx', { chain: 'base', tx_hash }, 200, body => {
      assert.deepEqual([body.status, body.block_number, body.value_eth, body.evidence.fees.total_fee_wei], ['confirmed', block, 0, '0']);
      assert.match(body.evidence.transaction.deposit_source_hash, /^0x[0-9a-f]{64}$/);
    }]),
  ...[['CVE-2017-1000373',6.5], ['CVE-2019-0791',8.8], ['CVE-2016-0037',7.5], ['CVE-2017-5144',9.8]].map(([cve_id, score]) =>
    ['vulnerability-priority', { cve_id }, 200, body => {
      assert.equal(body.cvss_base_score, score);
      assert.equal(body.evidence.cvss_version, '3.0');
    }]),
  ...[['0x51c0bf55b7af8915528e8c2fc4cd98d9575f2625','UOF'], ['0x508b843a76a8e0d27c3db40373d1b5702ef95a81','NATF'], ['0xd8c5a7251402032cc780dc5f097f22208943d1cb','USOI']].map(([token, symbol]) =>
    ['ethereum-token-holders', { token, chain: 'base' }, 200, body => {
      assert.equal(body.token_symbol, symbol);
      assert.equal(body.token, token);
      assert(Number.isSafeInteger(body.holders_count) && body.holders_count > 0);
    }]),
  ['ethereum-token-holders', { token: 'USDC.e', chain: 'base' }, 422, 'UNSUPPORTED_TOKEN_SCOPE'],
  ...[['research-query','question'], ['web-search','query'], ['grounded-chat','message']].flatMap(([path, key]) => [
    [path, { [key]: 'Will Sairopa B.V. trial NCT05856981 show positive results?' }, 200, body => {
      assert.match(body.reply ?? body.answer, /Uncertain.*NCT05856981/s);
      assert.match(body.reply ?? body.answer, /Sairopa B.V./);
    }],
    [path, { [key]: 'What is the status of NCT04280705?' }, 200, body => assert.match(body.reply ?? body.answer, /NCT04280705.*completed.*results are posted/s)],
    [path, { [key]: 'Will Wrong Sponsor trial NCT05856981 succeed?' }, 422, 'TRIAL_SPONSOR_MISMATCH'],
    [path, { [key]: 'Compare NCT05856981 and NCT04280705' }, 422, 'AMBIGUOUS_TRIAL_QUERY']
  ]),
  ...['Deep learning', 'A Relational Model of Data for Large Shared Data Banks'].map(title =>
    ['academic-search', { query: '"' + title + '"' }, 200, body => {
      assert(body.paper_titles.length > 0 && body.paper_titles.every(item => item.toLowerCase() === title.toLowerCase()));
      assert(body.total_matches <= 16);
    }]),
  ['gas-price', { chain: 'Arbitrum One' }, 200, body => {
    assert.equal(body.chain, 'arbitrum');
    assert(body.gas_price_gwei > 0);
    assert.equal(body.gas_price_gwei, Number((BigInt(body.evidence.price_wei) + 500n) / 1000n) / 1e6);
    assert.match(body.evidence.price_block.hash, /^0x[0-9a-f]{64}$/);
    assert(body.evidence.verification.sources.every(source => source.batches.length === 2));
  }],
  ...[
    ['eip155:42161', 'USDC', USDC_CONTRACTS.arbitrum],
    ['ethereum', 'USDT', ETHEREUM_USDT]
  ].map(([chain, token, contract]) => ['wallet', {
    chain, token, address: '0x0000000000000000000000000000000000000001'
  }, 200, body => {
    assert.equal(body.token_symbol, token);
    assert.equal(body.evidence.token, contract);
    assert.equal(body.evidence.token_decimals, '6');
    assert.equal(body.balance, Number(body.evidence.value_raw) / 1_000_000);
    assert.equal(body.evidence.verification.sources.length, 2);
  }]),
  ['wallet', { chain: 'arbitrum', token: 'USDT', address: opWallet }, 422, 'UNSUPPORTED_TOKEN_SYMBOL'],
  ['ethereum-token-supply', { token: 'ethereum:USDT' }, 200, body => {
    assert.equal(body.evidence.contract, ETHEREUM_USDT);
    assert.equal(body.evidence.decimals, 6);
    assert(body.total_supply > 0);
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ...[['Seattle', 'WA', 'unique_name_in_us_census'], ['Portland Oregon', 'OR', 'exact_place_and_state']]
    .map(([location, state, basis]) => ['weather/forecast', { location, window_hours: 6 }, 200, body => {
      assert.equal(body.evidence.hourly.length, 6);
      assert.equal(body.interpretation.location_resolution.state, state);
      assert.equal(body.interpretation.location_resolution.match_basis, basis);
      assert.equal(body.location, body.interpretation.location_resolution.coordinates);
    }]),
  ['weather/forecast', { location: 'Portland', window_hours: 6 }, 422, 'AMBIGUOUS_PLACE'],
  ['weather/forecast', { location: 'Paris, France', window_hours: 6 }, 422, 'UNSUPPORTED_STATE'],
  ['tx', { chain: 'eip155:42161', tx_hash: arbTx }, 200, body => {
    assert.deepEqual([body.status, body.block_number, body.from, body.to, body.value_eth],
      ['confirmed', 527076470, '0x8e303aea7e44a4bfd445d466ceef1297bd179ee7', '0xe844701934d9c6085b292e428f41b911cc0b3872', 0]);
    assert.equal(body.evidence.verification.sources.length, 2);
    const fees = body.evidence.fees;
    assert.equal(fees.gas_used_for_l1, '325');
    assert.equal(BigInt(fees.total_fee_wei), BigInt(fees.execution_fee_wei) + BigInt(fees.l1_data_fee_wei));
  }],
  ['academic-search', { query: 'https://doi.org/10.1038/nature14539' }, 200, body => {
    assert.deepEqual(body.paper_titles, ['Deep learning']);
    assert.deepEqual(body.dois, ['10.1038/nature14539']);
    assert.equal(body.total_matches, 1);
  }],
  ['academic-search', { query: 'Find the paper "A Relational Model of Data for Large Shared Data Banks" by E. F. Codd (1970)' }, 200, body => {
    assert.deepEqual(body.dois, ['10.1145/362384.362685']);
    assert.equal(body.total_matches, 1);
    assert.match(body.answer, /Communications of the ACM, 1970/);
  }],
  ['academic-search', { query: 'Paper "Go To Statement Considered Harmful" by Edsger W. Dijkstra' }, 200, body => {
    assert.deepEqual(body.dois, ['10.1145/362929.362947']);
    assert.match(body.answer, /Edsger W\. Dijkstra/);
  }],
  ['academic-search', { query: 'Papers by Leslie Lamport on distributed systems' }, 200, body => {
    assert.equal(body.paper_titles.length, 5);
    assert(body.answer.split('\n').every(line => line.includes('(Leslie Lamport,')));
    assert(!body.paper_titles.some(title => /Leslie Lamport/i.test(title)));
    assert.equal(body.evidence.total_matches_scope, 'verified_candidates');
  }],
  ['academic-search', { query: 'Find papers on graph neural networks for traffic forecasting' }, 200, body => {
    assert.equal(body.paper_titles.length, 5);
    assert(body.paper_titles.filter(title => /traffic/i.test(title)).length >= 3);
    assert.equal(new Set(body.dois.map(doi => doi.toLowerCase())).size, 5);
    assert(body.answer.includes('https://doi.org/'));
  }],
  ['dns-record', { name: 'bücher.de', record_type: 'A' }, 200, body => {
    assert.equal(body.has_record, true);
    assert.equal(body.evidence.name, 'xn--bcher-kva.de');
  }],
  ...['1.1.1.1', '2606:4700:4700::1111'].map(name => ['dns-record', { name, record_type: 'PTR' }, 200, body => {
    assert.equal(body.has_record, true);
    assert.match(body.evidence.name, /\.(?:in-addr|ip6)\.arpa$/);
    assert.equal(body.evidence.sources.length, 2);
  }]),
  ...['MSFT', 'GOOGL', 'AMZN', 'NVDA'].map(ticker => ['published-us-equity-quote', { ticker }, 200, body => {
    assert.equal(body.evidence.ticker, ticker);
    assert(body.price_usd > 0);
  }]),
  ['tx', { chain: 'eip155:10', tx_hash: opTx }, 200, body => {
    assert.equal(body.status, 'reverted');
    assert.equal(body.block_number, 159956803);
    assert.equal(body.evidence.chain_id, '10');
    assert.equal(body.value_eth, 0);
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ['tx', { chain: 'ethereum', tx_hash: '0xba709e47ec94d43db909e2b7d0b4c39d4bd540e4eb4161736c26514398dc3c76' }, 200, body => {
    assert.equal(body.status, 'confirmed');
    assert.equal(body.block_number, 26492424);
    assert.equal(body.to, '0x0f5649ec63d7801f77ca2c9c7e8805d299d574f2');
    assert.equal(body.evidence.transaction.to, null);
    assert.equal(body.evidence.receipt.contract_address, body.to);
    assert.equal(body.value_eth, 4.07);
  }],
  ...['USDC', USDC_CONTRACTS.optimism].map(token => ['wallet', { chain: 'OP Mainnet', address: opWallet, token }, 200, body => {
    assert.equal(body.token_symbol, 'USDC');
    assert.equal(body.evidence.token, USDC_CONTRACTS.optimism);
    assert.equal(body.evidence.token_decimals, '6');
    assert.equal(body.balance, Number(body.evidence.value_raw) / 1_000_000);
    assert.equal(body.evidence.verification.sources.length, 2);
  }]),
  ['wallet', { chain: 'OP Mainnet', address: opWallet, token: 'AMBIGUOUS' }, 422, 'UNSUPPORTED_TOKEN_SYMBOL'],
  ['gas-price', { chain: 'OP Mainnet' }, 200, body => {
    assert.equal(body.chain, 'optimism');
    const price = BigInt(body.evidence.price_wei);
    assert(price > 0n);
    assert.equal(body.gas_price_gwei, Number((price + 500n) / 1000n) / 1_000_000);
    assert.equal(body.evidence.execution_fee_wei_21000, (21_000n * price).toString());
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ['weather/forecast', { location: 'Des Moines, IA', window_hours: 72 }, 200, body => {
    assert.equal(body.evidence.hourly.length, 72);
    assert.equal(Date.parse(body.evidence.window.end_time) - Date.parse(body.evidence.window.start_time), 72 * 3600_000);
    assert.equal(body.precipitation_probability_pct, Math.max(...body.evidence.hourly.map(row => row.precipitation_probability_pct)));
  }]
];
const coveragePaths = new Set([
  ...coverageCases.map(([path]) => '/v2/' + path), '/v2/published-loan-benchmark', '/v2/compare-loan-benchmarks',
  '/v2/fedex-residential-window'
]);
const testedPaths = latestOnly ? new Map([...paths].filter(([path]) => latestPaths.has(path))) :
  additionsOnly ? new Map([...paths].filter(([path]) => !registeredPaths.has(path))) :
  coverageOnly ? new Map([...paths].filter(([path]) => coveragePaths.has(path))) : paths;

await mkdir(output, { recursive: true });
const descriptorPath = resolve(output, descriptorRoute.slice(1));
await writeFile(descriptorPath, yaml);

async function publicJson(url, limit, options = {}) {
  const signal = AbortSignal.timeout(12_000);
  const response = await fetch(url, { ...options, redirect: 'error', signal });
  assert.equal(response.status, 200, url);
  return JSON.parse(await boundedText(response, limit, signal));
}

function checkContract(intent, detail) {
  const definition = endpoints.get(intent);
  const mapping = descriptor.intent_mapping[intent];
  const endpoint = endpointDetails.get(mapping.endpoint);
  const required = endpoint.params.query.required.map(field => field.name);
  const optional = endpoint.params.query.optional.map(field => field.name);
  assert.equal(detail.intent_name, intent);
  assert.deepEqual(detail.request.params.filter(field => field.required).map(field => field.name).sort(), required.sort());
  assert.deepEqual(detail.request.params.filter(field => !field.required).map(field => field.name).sort(), optional.sort());
  assert.deepEqual(Object.keys(mapping.input).sort(), [...required, ...optional].sort());
  for (const param of [...endpoint.params.query.required, ...endpoint.params.query.optional]) {
    const canonical = detail.request.params.find(field => param.name === field.name);
    assert.equal(param.type, ['date', 'datetime', 'enum'].includes(canonical.type) ? 'string' : canonical.type, param.name);
  }
  if (definition) assert.deepEqual([detail.request.schema_version, detail.response.format_version], definition.versions);
  const missing = detail.response.fields.filter(field => !Object.hasOwn(mapping.output, field.name));
  assert.deepEqual(missing.map(field => field.name), definition?.omitted ?? []);
  assert(missing.every(field => field.off_chain && !field.scored && !field.processed));
  for (const [name, { path, unit }] of Object.entries(mapping.output)) {
    const field = detail.response.fields.find(field => field.name === name);
    assert(field, name);
    assert.equal(unit ?? null, field.unit ?? null, name);
    assert.equal(path, name);
  }
}

const contracts = new Map();
const failures = [];
const scopes = descriptor.semantics.supported_intents;
const intents = [...testedPaths.values()];
assert(scopes.length >= 51, 'The submission descriptor must cover more than 50 Intents');
assert.equal(new Set(scopes).size, scopes.length);
assert.equal(new Set(descriptor.endpoints.map(endpoint => endpoint.path)).size, scopes.length);
for (let offset = 0; offset < intents.length; offset += 6) {
  await Promise.all(intents.slice(offset, offset + 6).map(async intent => {
    try {
      const detail = await publicJson(registry + intent, 512_000);
      checkContract(intent, detail);
      contracts.set(intent, detail);
    } catch (error) {
      failures.push({ intent, error: error.message });
    }
  }));
}

let block;
if (!additionsOnly && !latestOnly && !coverageOnly) try {
  const data = await publicJson('https://ethereum-rpc.publicnode.com', 128_000, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBlockByNumber', params: ['finalized', false] })
  });
  block = Number(data.result.number);
  assert(Number.isSafeInteger(block) && block > 0);
} catch (error) {
  failures.push({ intent: 'ONCHAIN_METRIC_VERIFY_GENERAL', error: 'Could not select a current public block: ' + error.message });
}

const checks = [
  ['ethereum-balance-at-block', { address: '0x0000000000000000000000000000000000000000', block }, 200, body => {
    assert.equal(body.block, String(block));
    assert(body.balance_gwei > 0);
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ['ethereum-balance-at-block', { address: '0x0000000000000000000000000000000000000000', block, chain: 'solana' }, 422, 'UNSUPPORTED_SCOPE'],
  ['ethereum-token-supply', { token: 'ethereum:USDC' }, 200, body => {
    assert.equal(body.evidence.decimals, 6);
    assert(body.total_supply > 0);
    assert.equal(body.evidence.verification.sources.length, 2);
  }],
  ['ethereum-token-supply', { token: 'base:USDC' }, 422, 'UNSUPPORTED_TOKEN'],
  ['beacon-validator-balance', { validator_index: 0 }, 200, body => {
    assert.equal(body.evidence.validator_index, '0');
    assert(Number.isSafeInteger(body.evidence.finalized_slot));
    assert.match(body.evidence.block_root, /^0x[0-9a-f]{64}$/);
    assert([4, 5].includes(body.evidence.sources.length));
    assert(body.effective_balance > 0);
  }],
  ['beacon-validator-balance', { validator_index: '-1' }, 422, 'INVALID_INTEGER'],
  ['bitcoin-hashprice', { block_height: 800000 }, 200, body => {
    assert.equal(body.hashprice_sats_per_ph_day, 233214.268164);
    assert.equal(body.evidence.subsidy_sats, '625000000');
  }],
  ['bitcoin-hashprice', { block_height: 900000 }, 200, body => {
    assert.equal(body.hashprice_sats_per_ph_day, 49506.33367);
    assert.equal(body.evidence.subsidy_sats, '312500000');
  }],
  ['bitcoin-hashprice', { block_height: '-1' }, 422, 'INVALID_INTEGER'],
  ['uniswap-pool-liquidity', { pool, chain: 'ethereum' }, 200, async body => {
    assert.equal(body.evidence.pool, pool);
    assert.equal(body.evidence.verification.sources.length, 2);
    const indexed = await publicJson('https://api.dexscreener.com/latest/dex/pairs/ethereum/' + pool, 32_768);
    const row = indexed.pairs?.find(item => item.chainId === 'ethereum' && item.pairAddress?.toLowerCase() === pool);
    assert(row?.labels?.includes('v2') && Number.isFinite(row.liquidity?.usd) && row.liquidity.usd > 0);
    assert(Math.abs(body.liquidity_usd / row.liquidity.usd - 1) <= 0.10);
    return { indexer_liquidity_usd: row.liquidity.usd, relative_difference: body.liquidity_usd / row.liquidity.usd - 1 };
  }],
  ['uniswap-pool-liquidity', { pool, chain: 'base' }, 422, 'UNSUPPORTED_LIQUIDITY_POOL'],
  ['crypto-spot', { symbol: 'BTC' }, 200, body => {
    assert.equal(body.evidence.sources.length, 2);
    assert(body.price_usd > 0);
  }],
  ['crypto-spot', { symbol: 'ACME' }, 422, 'UNSUPPORTED_ASSET'],
  ['crypto-market-data', { asset: 'ETH' }, 200, body => {
    assert.equal(body.asset, 'ETH');
    assert(body.market_cap_usd > 0);
  }],
  ['crypto-market-data', { asset: 'AAPL' }, 422, 'UNSUPPORTED_ASSET'],
  ['invoice-reconcile', { invoice: 'A1|USD|19.95', ledger: 'A1|USD|19.85' }, 200, body => {
    assert.equal(body.reconciled, false);
    assert.equal(body.discrepancy, -0.1);
  }],
  ['invoice-reconcile', { invoice: 'A1|USD|19.95', ledger: 'A1|USD|19.95' }, 200, body => assert.equal(body.reconciled, true)],
  ['invoice-reconcile', { invoice: 'A1|USD|19.95', ledger: 'A2|USD|19.95' }, 422, 'LEDGER_REFERENCE_MISMATCH'],
  ['record-extraction', { content: 'merchant=Acme; total=19.95', fields: 'total,merchant' }, 200, body => {
    assert.equal(body.brief, 'total: 19.95; merchant: Acme');
  }],
  ['record-extraction', { content: 'merchant=Acme; total=19.95; total=29.95', fields: 'total' }, 422, 'INVALID_EXTRACTION_RECORD'],
  ['record-extraction', { content: 'Merchant: Acme Supply\r\nInvoice Number: RF-42\r\nTotal: USD 19.95', fields: 'total, invoice_number' },
    200, body => assert.equal(body.brief, 'total: USD 19.95; invoice_number: RF-42')],
  ['record-extraction', { content: 'Invoice Number: RF-42\ninvoice_number: RF-43', fields: 'invoice_number' },
    422, 'INVALID_EXTRACTION_RECORD'],
  ['record-extraction', { content: '{"Invoice Number":9007199254740993,"total":19.950}', fields: 'invoice_number,total' },
    200, body => assert.equal(body.brief, 'invoice_number: 9007199254740993; total: 19.950')],
  ['record-extraction', { content: '{"total":19.95,"\\u0074otal":29.95}', fields: 'total' },
    422, 'INVALID_EXTRACTION_RECORD'],
  ['tx', { chain: 'eip155:1', tx_hash: '0xf256e91cd3a0f1e154d09f8499f76d09f10dec2d5a02efc5e38fce3c041722e9' },
    200, body => assert.deepEqual([body.status, body.block_number, body.evidence.transferred_value_wei],
      ['confirmed', 25919999, '166165171022818'])],
  ['tx', { chain: 'eip155:137', tx_hash: '0xf256e91cd3a0f1e154d09f8499f76d09f10dec2d5a02efc5e38fce3c041722e9' },
    422, 'UNSUPPORTED_CHAIN'],
  ['vendor-vat', { vendor: 'Equinor ASA', vat_number: 'NO923609016MVA' }, 200, body => assert.equal(body.valid, true)],
  ['vendor-vat', { vendor: 'Wrong Company', vat_number: 'NO923609016MVA' }, 422, 'VENDOR_IDENTITY_MISMATCH'],
  ['mail-dns-status', { domain: 'gmail.com', record_type: 'MX' }, 200, body => assert.equal(body.lookup_ok, true)],
  ['mail-dns-status', { domain: 'example.invalid', record_type: 'MX' }, 200, body => assert.equal(body.lookup_ok, false)],
  ['mail-dns-status', { domain: 'gmail.com', record_type: 'BOGUS' }, 422, 'UNSUPPORTED_EMAIL_DNS_TYPE'],
  ...submissionCases, ...(portfolio ? [...portfolioCases, ...nextPortfolioCases, ...coverageCases] : [])
].filter(([path]) => testedPaths.has('/v2/' + path));

assert.deepEqual(new Set(checks.filter(([, , status]) => status === 200).map(([path]) => '/v2/' + path)), new Set(testedPaths.keys()));
for (const path of testedPaths.keys()) {
  const [suffix, supportedInput] = checks.find(([suffix, , status]) => '/v2/' + suffix === path && status === 200);
  const required = endpointDetails.get(path).params.query.required;
  assert(required.length > 0, path);
  for (const { name } of required) {
    assert(Object.hasOwn(supportedInput, name), `${path} lacks a positive fixture for required parameter ${name}`);
    const missingInput = { ...supportedInput };
    delete missingInput[name];
    checks.push([suffix, missingInput, 422, 'MISSING_PARAMETER']);
  }
  if (!hosted) {
    const first = required[0].name;
    const duplicate = new URLSearchParams(supportedInput);
    duplicate.append(first, duplicate.get(first));
    checks.push([suffix, duplicate.toString(), 422, 'DUPLICATE_PARAMETER']);
    checks.push([suffix, `${encodeURIComponent(first)}=%FF`, 400, 'INVALID_QUERY_ENCODING']);
  }
}
let worker;
if (!hosted) {
  const config = JSON.parse(await readFile(resolve(root, 'deploy/intent-expansion.wrangler.jsonc'), 'utf8'));
  const bundle = await build({
    entryPoints: [resolve(root, 'deploy/intent-expansion-worker.mjs')],
    bundle: true, write: false, format: 'esm', platform: 'browser', external: ['node:*']
  });
  const entrypoint = 'intent-expansion.mjs';
  worker = new Miniflare({ workers: [{ config: {
    name: 'intent-expansion-local', compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
    manifest: { mainModule: entrypoint, modules: { [entrypoint]: { type: 'esm', contents: bundle.outputFiles[0].text } } }
  } }] });
}
const call = path => hosted ? fetch(origin + path, { signal: AbortSignal.timeout(30_000), redirect: 'error' }) : worker.dispatchFetch(origin + path);

const checked = [];
try {
  const servedYaml = await call(descriptorRoute);
  assert.equal(servedYaml.status, 200, 'Deploy the expansion Worker before requesting hosted validation.');
  assert.equal(await boundedText(servedYaml, 300_000), yaml, 'Served descriptor does not match generated bytes');
  const health = await call(portfolio ? '/health/portfolio' : '/health');
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.deepEqual(healthBody.supported_intents, scopes);
  assert.deepEqual(healthBody.endpoints, [...paths.keys()]);
  assert.equal((await call('/miner.yaml')).status, 404, 'Candidate must expose only the declared provider routes and descriptor');
  let nextOasisRequest = 0;
  async function verify([path, params, status, expected]) {
    const fullPath = '/v2/' + path;
    const intent = paths.get(fullPath);
    const outputMapping = descriptor.intent_mapping[intent].output;
    const started = performance.now();
    const row = { path, intent, params, expected_status: status, passed: false };
    try {
      if (path === 'caiso-day-ahead-lmp' && status === 200) {
        // OASIS rejects bursts, including locally proxied requests.
        const now = Date.now();
        const start = Math.max(now, nextOasisRequest);
        nextOasisRequest = start + 6000;
        if (start > now) await new Promise(resolve => setTimeout(resolve, start - now));
      }
      const query = typeof params === 'string' ? params : new URLSearchParams(params).toString();
      const response = await call(fullPath + '?' + query);
      row.http_status = response.status;
      row.result = await response.json();
      assert.equal(response.status, status, row.result.error?.code ?? row.result.error ?? path);
      if (status === 200) {
        const detail = contracts.get(intent);
        assert(detail, 'Live contract verification failed for ' + intent);
        assert.equal(row.result.intent, intent);
        assert.deepEqual([row.result.request_schema_version, row.result.response_format_version],
          [detail.request.schema_version, detail.response.format_version]);
        const evidence = row.result.source_evidence ?? row.result.evidence;
        assert(evidence && evidence.verified_answer !== false);
        for (const field of detail.response.fields.filter(field => Object.hasOwn(outputMapping, field.name))) {
          const value = row.result[field.name];
          const type = { bool: 'boolean', integer: 'number', enum: 'string', date: 'string', datetime: 'string' }[field.type] ?? field.type;
          if (type === 'list') assert(Array.isArray(value), field.name);
          else assert.equal(typeof value, type, field.name);
          if (type === 'number') assert(Number.isFinite(value), field.name);
          if (field.type === 'integer') assert(Number.isSafeInteger(value), field.name);
          if (field.allowed) assert(field.allowed.includes(value), field.name);
          if (field.range) assert(value >= field.range[0] && value <= field.range[1], field.name);
        }
        const comparison = await expected(row.result);
        if (comparison !== undefined) row.comparison = comparison;
      } else {
        assert.equal(row.result.error?.code, expected);
        assert.equal(row.result.verified_answer, false);
        for (const field of Object.keys(outputMapping)) assert(!Object.hasOwn(row.result, field) || field === 'status', field);
      }
      row.passed = true;
    } catch (error) {
      row.error = error.message;
    }
    row.elapsed_ms = Math.round(performance.now() - started);
    console.log(path, row.passed ? 'pass' : row.error);
    return row;
  }
  for (let offset = 0; offset < checks.length; offset += 3) {
    checked.push(...await Promise.all(checks.slice(offset, offset + 3).map(verify)));
  }
  const retryable = new Set(['SOURCE_UNAVAILABLE', 'SOURCE_HTTP_ERROR', 'WEATHER_ARCHIVE_UNAVAILABLE', 'RPC_UNAVAILABLE']);
  for (const [index, first] of checked.entries()) {
    if (first.http_status !== 503 || !retryable.has(first.result?.error?.code)) continue;
    const retried = await verify(checks[index]);
    checked[index] = { ...retried, first_attempt: first };
  }
} finally {
  await worker?.dispose();
}

const reportPath = resolve(output, `${hosted ? 'hosted' : 'local'}-${compact ? 'compact-' : ''}${latestOnly ? 'latest' : additionsOnly ? 'additions' : coverageOnly ? 'coverage' : 'acceptance'}.json`);
const firstPass = checked.filter(row => (row.first_attempt ?? row).passed).length;
await writeFile(reportPath, JSON.stringify({
  checked_at: new Date().toISOString(), hosted, origin, descriptor_sha256: bytesHash(yaml),
  scope: 'Provider and node-contract checks. Platform admission, routing and delivery are separate.',
  mapped_intents: scopes.length, checked_intents: intents.length, contract_passes: contracts.size, contract_failures: failures,
  first_pass_cases: firstPass, checked
}, null, 2) + '\n');
console.log(`Contracts ${contracts.size}/${intents.length}. ${hosted ? 'Hosted' : 'Local'} cases ${checked.filter(row => row.passed).length}/${checked.length} (${firstPass} first pass).`);
console.log(descriptorPath);
console.log(reportPath);
if (failures.length || checked.some(row => !row.passed)) process.exitCode = 1;
