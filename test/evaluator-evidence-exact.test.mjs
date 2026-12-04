import assert from 'node:assert/strict';
import test from 'node:test';
import {checkExactWalletSnapshot} from '../evaluator-v2/wallet-evidence.mjs';
import {checkUnemploymentEvidence, SERIES, SOURCE_URL} from '../evaluator-v2/unemployment-evidence.mjs';
import {checkTransactionEvidence} from '../evaluator-v2/transaction-evidence.mjs';

test('wallet snapshot grades a sub-micro balance from the raw token and permits later corroboration', () => {
  const observed_at = '2026-11-10T00:00:15.000Z';
  const checked_at = '2026-11-10T00:00:18.000Z';
  const block = {hash: '0x' + 'b'.repeat(64), number: '0x100', timestamp: '0x' + (Date.parse(observed_at) / 1000 - 9).toString(16)};
  const address = '0x' + '1'.repeat(40);
  const request = {address, chain: 'base'};
  const evidence = {observed_at, checked_at, captures: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'].map(source => ({
    source, chain_id: '0x2105', block: {...block}, balance_wei: '0x1',
    query: {address, block_hash: block.hash, require_canonical: true}, captured_at: checked_at
  }))};
  const answer = {...request, token_symbol: 'ETH', as_of: observed_at};
  const raw = balance => JSON.stringify({...answer, balance: JSON.rawJSON(balance)});
  assert.equal(checkExactWalletSnapshot(request, evidence, raw('1e-18')).outcome, 'accept');
  for (const amount of ['0', '1.00000000000000001e-18', '0.0000000000000000011']) {
    assert.equal(checkExactWalletSnapshot(request, evidence, raw(amount)).outcome, 'reject');
  }
  assert.equal(checkExactWalletSnapshot(request, evidence, '{"balance":0,' + raw('1e-18').slice(1)).outcome, 'reject');
  const conflicting = structuredClone(evidence);
  conflicting.captures[0].balance_wei = '0x0';
  assert.equal(checkExactWalletSnapshot(request, conflicting, raw('1e-18')).refusal, 'BALANCE_DISAGREEMENT');
});

test('unemployment evaluator requires the requested country, year and series and grades exact percentages', () => {
  const request = {indicator: 'unemployment rate', country: 'IND', year: 2020};
  const row = {country: 'IND', year: 2020, rate_pct: '7.859'};
  const snapshot = {source_url: SOURCE_URL, series: SERIES, release: '2026-11-11', rows: [row]};
  const run = (s, raw) => checkUnemploymentEvidence(JSON.stringify(request), JSON.stringify(s), raw);
  assert.equal(run(snapshot, '{"rate_pct":7.8590}').outcome, 'accept');
  for (const raw of ['{"rate_pct":0.07859}', '{"rate_pct":7.859000000000000001}', '{"rate_pct":7.859,"year":2019}']) {
    assert.equal(run(snapshot, raw).outcome, 'reject');
  }
  assert.equal(run({...snapshot, rows: [{...row, year: 2019}]}, '{"rate_pct":7.859}').refusal, 'MISSING_SERIES_VALUE');
  assert.equal(run({...snapshot, rows: [row, row]}, '{"rate_pct":7.859}').refusal, 'AMBIGUOUS_SERIES_VALUE');
  assert.equal(run({...snapshot, series: 'SL.UEM.TOTL.NE.ZS'}, '{"rate_pct":7.859}').refusal, 'INVALID_SNAPSHOT');
});

test('transaction evidence grades zero transferred on revert and refuses conflicting receipt evidence', () => {
  const tx_hash = '0x' + '1'.repeat(64), blockHash = '0x' + '2'.repeat(64);
  const from = '0x' + '3'.repeat(40), to = '0x' + '4'.repeat(40);
  const tx = {chainId: '0x2105', hash: tx_hash, blockHash, blockNumber: '0x5', transactionIndex: '0x0', from, to, value: '0x1'};
  const receipt = {transactionHash: tx_hash, blockHash, blockNumber: '0x5', transactionIndex: '0x0', from, to, status: '0x0'};
  const block = {hash: blockHash, number: '0x5', transactions: [tx_hash]};
  const captures = ['Base', 'PublicNode'].map(operator => ({operator, capture: structuredClone({chainId: tx.chainId, transaction: tx, receipt, block})}));
  const request = {chain: 'base', tx_hash};
  const canonical = {tx_hash, from, to, block_number: 5, status: 'reverted', value_eth: 0};
  const run = answer => checkTransactionEvidence(request, captures, JSON.stringify(answer));
  assert.equal(run(canonical).outcome, 'accept');
  assert.equal(run({...canonical, value_eth: 1e-18}).reason, 'TRANSFERRED_VALUE_MISMATCH');
  captures[1].capture.receipt.status = '0x1';
  assert.equal(run(canonical).refusal, 'REFERENCE_DISAGREEMENT');
});
