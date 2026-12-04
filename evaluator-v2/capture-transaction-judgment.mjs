import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkTransactionEvidence } from './transaction-evidence.mjs';
import { referenceOutcome } from '../tools/lib/provider-tx-acceptance.mjs';

const sources = ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'];
const windows = { train: 240, validation: 12000, holdout: 24000 };
const hex = value => '0x' + value.toString(16);

async function rpc(source, method, params = []) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(source, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(14000),
      });
      assert(response.ok, 'HTTP ' + response.status);
      const data = await response.json();
      assert(data.id === 1 && !data.error && data.result !== undefined, 'Missing result');
      return data.result;
    } catch (error) {
      if (attempt === 2) throw new Error(new URL(source).host + ' ' + method + ': ' + error.message);
      await delay(750 * (attempt + 1));
    }
  }
}

const transactionFields = ['hash', 'from', 'to', 'blockHash', 'blockNumber', 'transactionIndex', 'value', 'chainId'];
const receiptFields = ['transactionHash', 'from', 'to', 'blockHash', 'blockNumber', 'transactionIndex', 'status'];
const select = (object, fields) => Object.fromEntries(fields.map(field => [field, object?.[field]]));

function weiToEth(wei) {
  const digits = wei.padStart(19, '0');
  const fraction = digits.slice(-18).replace(/0+$/, '');
  return digits.slice(0, -18) + (fraction ? '.' + fraction : '');
}

async function captureBlock(height) {
  const blockTag = hex(height);
  const observations = await Promise.all(sources.map(async operator => {
    const [block, receipts] = await Promise.all([
      rpc(operator, 'eth_getBlockByNumber', [blockTag, true]),
      rpc(operator, 'eth_getBlockReceipts', [blockTag]),
    ]);
    assert(block?.number === blockTag && receipts?.length === block.transactions.length, 'Incomplete block');
    const txs = new Map(block.transactions.map(tx => [tx.hash, select(tx, transactionFields)]));
    const receiptsByHash = new Map(receipts.map(row => [row.transactionHash, select(row, receiptFields)]));
    return { operator, txs, receiptsByHash, block: {
      hash: block.hash, number: block.number, transactions: [...txs.keys()],
    } };
  }));
  assert.deepEqual(observations[0].block, observations[1].block, 'Block disagreement');
  const cases = [];
  for (const [txHash, tx] of observations[0].txs) {
    if (!tx.to || tx.chainId !== '0x2105') continue;
    const request = { chain: 'base', tx_hash: txHash };
    const references = observations.map(({ operator, txs, receiptsByHash, block }) => ({
      operator, capture: {
        chainId: '0x2105', transaction: txs.get(txHash), receipt: receiptsByHash.get(txHash), block,
      },
    }));
    const facts = referenceOutcome(references[0].capture, { chain: 'base', txHash });
    const { tx_hash, status, from, to, block_number, transferred_wei } = facts;
    const fields = JSON.stringify({ tx_hash, status, from, to }).slice(0, -1);
    const canonical = fields + ',"block_number":' + block_number + ',"value_eth":' + weiToEth(transferred_wei) + '}';
    assert.equal(checkTransactionEvidence(request, references, canonical).outcome, 'accept');
    cases.push({ facts, references });
  }
  return { height: String(height), cases };
}

async function main() {
  const [out, rawCount, rawAnchor] = process.argv.slice(2);
  const count = Number(rawCount ?? 90);
  assert(out && Number.isInteger(count) && count >= 30 && count <= 150, 'Usage: OUT BLOCKS_PER_SPLIT [ANCHOR]');
  await mkdir(out, { recursive: true });
  const chains = await Promise.all(sources.map(source => rpc(source, 'eth_chainId')));
  assert(chains.every(chain => chain === '0x2105'), 'Unexpected source chain ID');
  const anchor = BigInt(rawAnchor ?? await rpc(sources[0], 'eth_blockNumber'));
  const plan = { anchor: String(anchor), sources, chain_id: chains[0], count, stride: 53, windows };
  await writeFile(join(out, 'plan.json'), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
  const summary = {};
  for (const [split, offset] of Object.entries(windows)) {
    const observations = [];
    const errors = [];
    const totals = { success: 0, revert: 0, success_with_value: 0, revert_with_value: 0 };
    for (let position = 0; position < count; position++) {
      const height = anchor - BigInt(offset + position * plan.stride);
      try {
        const block = await captureBlock(height);
        for (const { facts } of block.cases) {
          const outcome = facts.status === 'reverted' ? 'revert' : 'success';
          totals[outcome]++;
          if (facts.attempted_wei !== '0') totals[outcome + '_with_value']++;
        }
        observations.push(block);
      } catch (error) {
        errors.push({ height: String(height), error: error.message });
      }
      await delay(180);
    }
    assert(observations.length >= Math.floor(count * 0.75), 'Too few cross-checked blocks: ' + split);
    await writeFile(join(out, split + '.jsonl'), observations.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' });
    summary[split] = { captured_blocks: observations.length, errors, ...totals };
    console.log(split, JSON.stringify({ captured_blocks: observations.length, ...totals, errors: errors.length }));
  }
  await writeFile(join(out, 'receipt.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
