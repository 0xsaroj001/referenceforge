import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkTransactionEvidence } from './transaction-evidence.mjs';
import { referenceOutcome } from '../tools/lib/provider-tx-acceptance.mjs';

const sources = ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'];
const registry = 'https://data.brreg.no/enhetsregisteret/api/enheter';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hex = value => '0x' + value.toString(16);

async function fetchJson(url, body) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), ...(body && {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
    }) });
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      await new Promise(resolve => setTimeout(resolve, 1200 * (attempt + 1)));
      continue;
    }
    assert(response.ok, new URL(url).hostname + ' HTTP ' + response.status);
    return response.json();
  }
}

async function rpc(url, method, ...params) {
  const result = await fetchJson(url, { jsonrpc: '2.0', id: 1, method, params });
  assert(result.id === 1 && Object.hasOwn(result, 'result') && !result.error, method + ' failed');
  return result.result;
}

function decimalWei(raw) {
  const digits = raw.padStart(19, '0');
  const fraction = digits.slice(-18).replace(/0+$/, '');
  return digits.slice(0, -18) + (fraction ? '.' + fraction : '');
}

function transactionAnswer(facts, changes = {}) {
  const { tx_hash, status, from, to, block_number, transferred_wei } = { ...facts, ...changes };
  const fields = { tx_hash, status, from, to };
  return JSON.stringify(fields).slice(0, -1)
    + ',"block_number":' + block_number + ',"value_eth":' + decimalWei(transferred_wei) + '}';
}

async function captureBlock(height) {
  return Promise.all(sources.map(async operator => {
    const [block, receipts] = await Promise.all([
      rpc(operator, 'eth_getBlockByNumber', hex(height), true),
      rpc(operator, 'eth_getBlockReceipts', hex(height))
    ]);
    assert(block?.number === hex(height) && receipts?.length === block.transactions.length);
    return { operator, block, receipts: new Map(receipts.map(receipt => [receipt.transactionHash, receipt])) };
  }));
}

async function transactionRows(anchor, offset, blockCount, split) {
  const rows = [], captures = [];
  for (let position = 0; position < blockCount; position++) {
    const height = anchor - BigInt(offset + position * 4);
    const blocks = await captureBlock(height);
    const witnesses = new Map(blocks[1].block.transactions.map(tx => [tx.hash, tx]));
    const cases = [];
    for (const tx of blocks[0].block.transactions) {
      if (!tx.to || tx.chainId !== '0x2105' || !witnesses.has(tx.hash)) continue;
      const request = { chain: 'base', tx_hash: tx.hash };
      const references = blocks.map(({ operator, block, receipts }, i) => ({
        operator, capture: {
          chainId: '0x2105', transaction: i ? witnesses.get(tx.hash) : tx, receipt: receipts.get(tx.hash),
          block: { hash: block.hash, number: block.number, transactions: block.transactions.map(x => x.hash) }
        }
      }));
      const facts = referenceOutcome(references[0].capture, { chain: 'base', txHash: tx.hash });
      assert.equal(checkTransactionEvidence(request, references, transactionAnswer(facts)).outcome, 'accept');
      cases.push({ request, references, facts });
      if (cases.length === 12) break;
    }
    captures.push(...cases);
    for (let i = 0; i + 1 < cases.length; i++) {
      const { request, references, facts } = cases[i];
      const neighbor = cases[i + 1].facts;
      const alternate = [
        { tx_hash: neighbor.tx_hash },
        { status: facts.status === 'confirmed' ? 'reverted' : 'confirmed' },
        { from: neighbor.from === facts.from ? neighbor.to : neighbor.from },
        { block_number: String(height + 1n) },
        { transferred_wei: facts.transferred_wei === '0' ? '1000000000000000' : '0' }
      ];
      const group = (i + position) % alternate.length;
      const chosen = transactionAnswer(facts);
      const rejected = transactionAnswer(facts, alternate[group]);
      if (chosen === rejected) continue;
      assert.equal(checkTransactionEvidence(request, references, rejected).outcome, 'reject');
      const prompt = split === 'train'
        ? `Look up Base transaction ${request.tx_hash}. Give its hash, status, sender, recipient, block and native ETH transferred.`
        : `For ${request.tx_hash} on Base mainnet, return the original transaction details and whether it went through.`;
      rows.push({ prompt, chosen, rejected, group });
    }
  }
  return { rows, captures };
}

function corporateRecord(entity) {
  const address = entity.forretningsadresse;
  assert(/^\d{9}$/.test(entity.organisasjonsnummer) && entity.navn?.trim());
  assert(/^\d{4}-\d{2}-\d{2}$/.test(entity.stiftelsesdato) && address?.landkode === 'NO');
  for (const key of ['konkurs', 'underAvvikling', 'underTvangsavviklingEllerTvangsopplosning']) {
    assert.equal(typeof entity[key], 'boolean');
  }
  return {
    legal_name: entity.navn, registration_id: entity.organisasjonsnummer, jurisdiction: 'NO',
    incorporated: entity.stiftelsesdato,
    active: !entity.slettedato && !entity.konkurs && !entity.underAvvikling && !entity.underTvangsavviklingEllerTvangsopplosning,
    registered_address: [...address.adresse, address.postnummer + ' ' + address.poststed, 'Norway'].join(', ')
  };
}

async function corporateRows(page, split) {
  const url = new URL(registry);
  url.search = new URLSearchParams({ organisasjonsform: 'AS', size: '100', page: String(page) });
  const result = await fetchJson(url);
  const records = result._embedded.enheter.flatMap(entity => {
    try { return [{ entity, record: corporateRecord(entity) }]; } catch (error) {
      if (error instanceof TypeError || error.code === 'ERR_ASSERTION') return [];
      throw error;
    }
  });
  const rows = [], captures = [];
  for (let i = 0; i + 1 < records.length; i++) {
    const { entity, record } = records[i];
    const { record: neighbor } = records[i + 1];
    const group = i % 5;
    const field = ['registration_id', 'legal_name', 'incorporated', 'registered_address', 'active'][group];
    const value = field === 'active' ? !record.active : neighbor[field];
    if (value === record[field]) continue;
    const chosen = JSON.stringify(record), rejected = JSON.stringify({ ...record, [field]: value });
    const prompt = split === 'train'
      ? `Find the official Norwegian company record for organization number ${record.registration_id}.`
      : `Can you look up Norwegian company ${record.registration_id} in the official business register?`;
    rows.push({ prompt, chosen, rejected, group });
    captures.push({ source: url.href, entity, record });
  }
  return { rows, captures };
}

async function main() {
  const [family, out, providedAnchor, ...extra] = process.argv.slice(2);
  assert(out && !extra.length && ['ONCHAIN_TX_LOOKUP', 'CORPORATE_REGISTRY_LOOKUP'].includes(family));
  assert(!providedAnchor || (family === 'ONCHAIN_TX_LOOKUP' && /^\d+$/.test(providedAnchor)));
  await mkdir(out, { recursive: true });
  const anchor = family === 'ONCHAIN_TX_LOOKUP'
    ? BigInt(providedAnchor ?? await rpc(sources[0], 'eth_blockNumber')) : null;
  const manifest = { family, captured_at: new Date().toISOString(), anchor: anchor?.toString(), splits: {} };
  const prompts = new Set();
  for (const [split, offset, count, page] of [['train', 64, 10, 14], ['validation', 128, 4, 27], ['holdout', 256, 4, 42]]) {
    const { rows, captures } = family === 'ONCHAIN_TX_LOOKUP'
      ? await transactionRows(anchor, offset, count, split) : await corporateRows(page, split);
    assert(rows.length >= 30, split + ' has too few validated pairs');
    for (const row of rows) {
      const identity = row.prompt.match(family === 'ONCHAIN_TX_LOOKUP' ? /0x[0-9a-f]{64}/ : /\d{9}/)[0];
      assert(!prompts.has(identity), 'Duplicate entity across splits');
      prompts.add(identity);
    }
    const bytes = rows.map(({ group, ...pair }) => JSON.stringify(pair)).join('\n') + '\n';
    await writeFile(join(out, split + '.jsonl'), bytes, { flag: 'wx' });
    await writeFile(join(out, split + '.evidence.json'), JSON.stringify({ groups: rows.map(row => row.group), captures }) + '\n', { flag: 'wx' });
    manifest.splits[split] = { rows: rows.length, sha256: sha(bytes) };
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(manifest));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
