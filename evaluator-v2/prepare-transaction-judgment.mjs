import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkTransactionEvidence } from './transaction-evidence.mjs';

const family = 'ONCHAIN_TX_LOOKUP';
const maxTokens = 160;
const tokenizerHash = '67bc76f8b9386efba1a761c1c8e5ad439fd0eaf1c2826e9dd1a205c7af4dc456';
const splits = ['train', 'validation', 'holdout'];
const negativeTypes = ['receipt_status', 'receipt_mismatch', 'attempted_vs_transferred'];
const statusOptions = ['confirmed', 'reverted'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const short = row => row.facts.tx_hash.slice(-8);
const otherStatus = status => status === 'confirmed' ? 'reverted' : 'confirmed';

const questions = {
  receipt_status: ['Did the Base transaction execute successfully?', 'What was the Base transaction’s execution outcome?'],
  receipt_mismatch: ['Which outcome applies to the requested Base transaction?', 'Reconcile the two receipt excerpts. Did the Base transaction execute?'],
  attempted_vs_transferred: ['How much native ETH actually moved on Base?', 'What native ETH amount did this Base transaction transfer?'],
};
const statusTexts = [
  (ref, ok) => `Base transaction …${ref} was ${ok ? 'confirmed' : 'reverted'}.`,
  (ref, ok) => `The call ending …${ref} ${ok ? 'went through' : 'rolled back'}.`,
  (ref, ok) => `Execution ${ok ? 'succeeded' : 'failed'} for …${ref}.`,
  (ref, ok) => `For …${ref}, the transaction ${ok ? 'completed successfully' : 'ended in a revert'}.`,
];
const valueTexts = [
  (ref, eth) => `Base transaction …${ref} transferred ${eth} ETH.`,
  (ref, eth) => `${eth} ETH moved as native value on …${ref}.`,
  (ref, eth) => `The actual transfer for …${ref} was ${eth} ETH.`,
  (ref, eth) => `The recipient received ${eth} ETH in top-level value for …${ref}.`,
];

function eth(wei) {
  const digits = wei.padStart(19, '0');
  const remainder = digits.slice(-18).replace(/0+$/, '');
  return digits.slice(0, -18) + (remainder ? '.' + remainder : '');
}

function seededOrder(rows, seed, key) {
  return rows.map(row => [sha(seed + ':' + key(row)), row])
    .sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row);
}

function excerpt(witness, style) {
  const { tx_hash, status } = witness;
  const statusCode = status === 'confirmed' ? '0x1' : '0x0';
  const ref = tx_hash.slice(-8);
  return style % 2 ? `Receipt …${ref}: status ${statusCode}` : `receipt(tx=…${ref}, status=${statusCode})`;
}

function chooseRows(blocks, split) {
  const candidates = [];
  for (const block of blocks) {
    for (const row of block.cases) {
      const witness = block.cases.find(other =>
        other.facts.status !== row.facts.status && short(other) !== short(row));
      if (witness) candidates.push({ ...row, witness });
    }
  }
  const order = seededOrder(candidates, split, row => row.facts.tx_hash);
  const byStratum = [];
  const assigned = new Set();
  for (const negative_type of [...negativeTypes].reverse()) {
    const quotas = split === 'train' ? [84, 84, 22] : [24, 24, 12];
    const target = quotas[negativeTypes.indexOf(negative_type)];
    const matching = status => order.filter(row => row.facts.status === status &&
      !assigned.has(row.facts.tx_hash) &&
      (negative_type !== 'attempted_vs_transferred' || row.facts.attempted_wei !== '0'));
    const groups = statusOptions.map(matching);
    const balancedCount = Math.min(target, ...groups.map(rows => rows.length));
    assert(balancedCount >= (negative_type === 'attempted_vs_transferred' ? 5 : target),
      split + ' lacks cross-checked cases for ' + negative_type);
    for (const rows of groups) {
      const chosen = rows.slice(0, balancedCount);
      for (const row of chosen) assigned.add(row.facts.tx_hash);
      byStratum.push(chosen.map((row, index) => ({ ...row, negative_type, style: index % 8 })));
    }
  }
  // Freeze an interleaved prefix. The first 30 cover all six strata evenly.
  const strata = byStratum.reverse();
  return Array.from({ length: Math.max(...strata.map(rows => rows.length)) }, (_, i) =>
    strata.flatMap(rows => rows[i] ? [rows[i]] : [])).flat();
}

function makePairs(row) {
  const { facts, witness, style, negative_type } = row;
  const suffix = short(row);
  const isValue = negative_type === 'attempted_vs_transferred';
  const usesDecoy = negative_type === 'receipt_mismatch';
  const question = questions[negative_type][Math.floor(style / 2) % 2];
  const task = `${question} Transaction ending …${suffix}.`;
  const renderer = (status, onlyForeign = false) => {
    const actual = excerpt({ ...facts, status }, style);
    const decoy = excerpt({ ...witness.facts, status: status === facts.status ?
      witness.facts.status : otherStatus(witness.facts.status) }, style);
    const receipts = onlyForeign ? [excerpt(witness.facts, style)] :
      usesDecoy ? (style % 2 ? [actual, decoy] : [decoy, actual]) : [actual];
    if (isValue) receipts.unshift(`Transaction …${suffix}: requested value ${eth(facts.attempted_wei)} ETH`);
    return task + '\n' + receipts.join('\n');
  };
  const candidate = status => {
    if (!isValue) return statusTexts[style % statusTexts.length](suffix, status === 'confirmed');
    const transferred = eth(status === 'confirmed' ? facts.attempted_wei : '0');
    return valueTexts[style % valueTexts.length](suffix, transferred);
  };
  const pair = (prompt, chosen, rejected) => ({ prompt, chosen, rejected, negative_type });
  const chosen = candidate(facts.status);
  const rejected = candidate(otherStatus(facts.status));
  const abstain = `The supplied receipt does not establish an outcome for …${suffix}.`;
  return {
    grounded: pair(renderer(facts.status), chosen, rejected),
    evidence_removed: pair(task, chosen, rejected),
    evidence_inverted: pair(renderer(otherStatus(facts.status)), rejected, chosen),
    foreign_receipt: pair(renderer(facts.status, true), abstain, chosen),
    foreign_receipt_bound: pair(renderer(facts.status), chosen, abstain),
    hash_only: pair(`${question} Transaction ${facts.tx_hash}.`, chosen, rejected),
  };
}

function normalize(candidate) {
  if (/does not establish an outcome/i.test(candidate)) return { abstain: true };
  const ref = candidate.match(/…([a-f0-9]{8})\b/i)?.[1];
  const amount = candidate.match(/\b(\d+(?:\.\d+)?) ETH\b/i)?.[1];
  if (amount !== undefined) return { ref, amount };
  const success = /\b(confirmed|succeeded|went through|completed successfully)\b/i.test(candidate);
  const failure = /\b(reverted|failed|rolled back|ended in a revert)\b/i.test(candidate);
  assert.notEqual(success, failure, 'Unresolved assertion');
  return { ref, status: success ? 'confirmed' : 'reverted' };
}

function sourceChecker(row, candidate) {
  const claim = normalize(candidate);
  if (claim.abstain || claim.ref !== short(row)) return 0;
  const { tx_hash, status, from, to, block_number, transferred_wei } = row.facts;
  const fields = JSON.stringify({ tx_hash, status: claim.status ?? status, from, to }).slice(0, -1);
  const canonical = fields + ',"block_number":' + block_number + ',"value_eth":' + (claim.amount ?? eth(transferred_wei)) + '}';
  const result = checkTransactionEvidence({ chain: 'base', tx_hash }, row.references, canonical);
  assert.notEqual(result.outcome, 'abstain', 'Source baseline could not verify agreed evidence');
  return Number(result.outcome === 'accept');
}

function lastReceiptBaseline(prompt, candidate) {
  const claim = normalize(candidate);
  const badStatus = [...prompt.matchAll(/status[= ](0x[01])/g)].at(-1)?.[1] === '0x1'
    ? 'confirmed' : 'reverted';
  const badValue = prompt.match(/requested value (\d+(?:\.\d+)?) ETH/)?.[1];
  return Number(claim.amount === undefined ? claim.status === badStatus : claim.amount === badValue);
}

function compare(rows, scores) {
  const groups = { overall: { wins: 0, ties: 0, pairs: 0 } };
  for (const [index, pair] of rows.entries()) {
    const pos = scores(index, pair, pair.chosen);
    const neg = scores(index, pair, pair.rejected);
    const group = groups[pair.negative_type] ??= { wins: 0, ties: 0, pairs: 0 };
    for (const metric of [group, groups.overall]) {
      metric.wins += Number(pos > neg);
      metric.ties += Number(pos === neg);
      metric.pairs++;
    }
  }
  return groups;
}

async function put(out, name, rows) {
  const bytes = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  const file = join(out, name + '.jsonl');
  await writeFile(file, bytes, { flag: 'wx' });
  return { file, rows: rows.length, pairs: rows.length, sha256: sha(bytes) };
}

const tokenAudit = `
import json, sys
from pathlib import Path
from tokenizers import Tokenizer
tok = Tokenizer.from_file(sys.argv[1])
tok.no_padding()
tok.no_truncation()
stats = {}
for filename in sys.argv[2:]:
    rows = [json.loads(line) for line in Path(filename).read_text(encoding='utf-8').splitlines()]
    strings = [f"### Task:\\n{r['prompt']}\\n\\n### Answer:\\n{r[side]}" for r in rows for side in ('chosen','rejected')]
    sizes = [len(enc.ids) for enc in tok.encode_batch(strings)]
    stats[Path(filename).stem] = {'max': max(sizes), 'average': round(sum(sizes)/len(sizes), 1)}
print(json.dumps(stats))
`;

async function main() {
  const [src, out, tokenizer, python, ...extra] = process.argv.slice(2);
  assert(src && out && tokenizer && python && !extra.length, 'Usage: SOURCE OUT TOKENIZER_JSON PYTHON_EXE');
  assert.equal(sha(await readFile(tokenizer)), tokenizerHash, 'Canonical Foundation tokenizer hash mismatch');
  const sourcePlan = JSON.parse(await readFile(join(src, 'plan.json'), 'utf8'));
  const sourceReceipt = await readFile(join(src, 'receipt.json'));
  const manifest = { family, intent: family + '_GENERAL', max_tokens: maxTokens,
    tokenizer_sha256: tokenizerHash, source_plan: sourcePlan, source_receipt_sha256: sha(sourceReceipt),
    split_unit: 'Disjoint block windows; transaction and witness hashes never cross partitions',
    scope: 'Base mainnet mined transaction execution status, receipt identity, and exact top-level native value in concise text answers over supplied RPC excerpts',
    splits: {}, diagnostics: {},
  };
  const files = [];
  const blockOwners = new Map();
  const txOwners = new Map();
  await mkdir(out, { recursive: false });
  for (const split of splits) {
    const upstream = await readFile(join(src, split + '.jsonl'));
    const blocks = upstream.toString('utf8').trim().split('\n').map(JSON.parse);
    for (const { height, cases } of blocks) {
      assert(!blockOwners.has(height), 'Block crosses partitions');
      blockOwners.set(height, split);
      for (const { facts } of cases) {
        assert(!txOwners.has(facts.tx_hash), 'Transaction crosses partitions');
        txOwners.set(facts.tx_hash, split);
      }
    }
    const selected = chooseRows(blocks, split);
    const examples = selected.map(makePairs);
    const rows = examples.map(({ grounded }) => grounded);
    const { file, ...digest } = await put(out, split, rows);
    files.push(file);
    manifest.splits[split] = { ...digest, source_sha256: sha(upstream) };
    await put(out, split + '.source-index', selected.map(row => ({
      tx_hash: row.facts.tx_hash, witness_hash: row.witness.facts.tx_hash, block_number: row.facts.block_number,
      actual_status: row.facts.status, attempted_wei: row.facts.attempted_wei, negative_type: row.negative_type,
    })));
    const exact = compare(rows, (index, _pair, candidate) => sourceChecker(selected[index], candidate));
    assert.equal(exact.overall.wins, rows.length, 'A pair failed the source-bound checker');
    if (split !== 'holdout') continue;
    const weak = compare(rows, (_index, pair, candidate) => lastReceiptBaseline(pair.prompt, candidate));
    const length = compare(rows, (_index, _pair, candidate) => candidate.length);
    const stratumCount = {};
    for (const row of selected.slice(0, 30)) {
      const stratum = row.negative_type + '/' + row.facts.status;
      stratumCount[stratum] = (stratumCount[stratum] ?? 0) + 1;
    }
    assert.equal(Object.keys(stratumCount).length, 6);
    assert(Object.values(stratumCount).every(count => count === 5));
    manifest.native_prefix_30 = stratumCount;
    for (const name of Object.keys(examples[0]).filter(name => name !== 'grounded')) {
      const { file: diagnostic, ...digest } = await put(out, name, examples.map(example => example[name]));
      files.push(diagnostic);
      manifest.diagnostics[name] = digest;
    }
    await writeFile(join(out, 'baseline.json'), JSON.stringify({
      exact_two_source: exact, naive_receipt_order_and_requested_value: weak, length_longer: length,
      exact_scope: 'The candidate assertion is extracted from concise benchmark prose, then checked by the existing exact-field validator. Unasserted fields use the independently verified values.',
      source_checker_kind: 'Deterministic benchmark reference only. It requires exact RPC records that are unavailable to a bare hash offline.',
    }, null, 2) + '\n', { flag: 'wx' });
  }
  const audit = spawnSync(python, ['-c', tokenAudit, tokenizer, ...files], { encoding: 'utf8' });
  assert.equal(audit.status, 0, audit.stderr || 'Token audit did not run');
  manifest.rendered_token_counts = JSON.parse(audit.stdout);
  assert(Object.values(manifest.rendered_token_counts).every(({ max }) => max <= maxTokens), 'Truncated input');
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(manifest));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
