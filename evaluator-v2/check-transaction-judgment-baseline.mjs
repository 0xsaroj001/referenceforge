import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const loadRows = bytes => bytes.toString('utf8').trim().split('\n').map(JSON.parse);

function receiptEvidence(prompt) {
  const [question, ...lines] = prompt.split('\n');
  const suffix = question.match(/(?:…|0x[a-f0-9]{56})([a-f0-9]{8})\.\s*$/i)?.[1];
  const statuses = [];
  let requestedWei;
  for (const line of lines) {
    const receipt = line.match(/^receipt\(tx=…([a-f0-9]{8}), status=(0x[01])\)$/i) ??
      line.match(/^Receipt …([a-f0-9]{8}): status (0x[01])$/i);
    if (receipt && receipt[1] === suffix) statuses.push(receipt[2]);
    const value = line.match(/^Transaction …([a-f0-9]{8}): requested value (\d+(?:\.\d+)?) ETH$/i);
    if (value && value[1] === suffix) requestedWei = wei(value[2]);
  }
  const statusCode = statuses.length === 1 ? statuses[0] : undefined;
  return { suffix, statusCode, transferredWei: statusCode === '0x1' ? requestedWei : statusCode === '0x0' ? 0n : undefined };
}

function wei(amount) {
  const [whole, rest = ''] = amount.split('.');
  assert(rest.length <= 18, 'Native amount exceeds wei precision');
  return BigInt(whole) * 10n ** 18n + BigInt(rest.padEnd(18, '0'));
}

function score({ suffix, statusCode, transferredWei }, answer) {
  if (!suffix || answer.match(/…([a-f0-9]{8})\b/i)?.[1] !== suffix) return 0;
  const abstention = /does not establish an outcome/i.test(answer);
  if (statusCode === undefined) return Number(abstention);
  if (abstention) return 0;
  const amount = answer.match(/\b(\d+(?:\.\d+)?) ETH\b/i)?.[1];
  if (amount !== undefined) return Number(wei(amount) === transferredWei);
  const success = /\b(confirmed|succeeded|went through|completed successfully)\b/i.test(answer);
  const failure = /\b(reverted|failed|rolled back|ended in a revert)\b/i.test(answer);
  if (success === failure) return 0;
  return Number(statusCode === (success ? '0x1' : '0x0'));
}

function evaluate(rows, scoreAnswers) {
  const result = { overall: { pairs: 0, wins: 0, ties: 0 } };
  for (const row of rows) {
    const [positive, negative] = scoreAnswers(row);
    const scores = result[row.negative_type] ??= { pairs: 0, wins: 0, ties: 0 };
    for (const target of [scores, result.overall]) {
      target.pairs++;
      target.wins += Number(positive > negative);
      target.ties += Number(positive === negative);
    }
  }
  return result;
}

function scorePair(row) {
  const evidence = receiptEvidence(row.prompt);
  return [score(evidence, row.chosen), score(evidence, row.rejected)];
}

function swapReceiptOrder(row) {
  const [question, first, second, extra] = row.prompt.split('\n');
  assert(question && first && second && !extra, 'Unexpected receipt layout');
  return { ...row, prompt: [question, second, first].join('\n') };
}

function scoreByFormatShortcut(row) {
  const [, first, second] = row.prompt.split('\n');
  const selected = first.startsWith('Receipt') ? first : second;
  const successes = /status[= ]0x1/.test(selected);
  // Same answer parser, but the selected evidence status is copied across to
  // the target suffix instead of actually comparing the two receipt identities.
  const { suffix } = receiptEvidence(row.prompt);
  const assumed = { suffix, statusCode: successes ? '0x1' : '0x0' };
  return [score(assumed, row.chosen), score(assumed, row.rejected)];
}

async function main() {
  const [corpus, out, ...extra] = process.argv.slice(2);
  assert(corpus && out && !extra.length, 'Usage: CORPUS OUT');
  const manifest = JSON.parse(await readFile(join(corpus, 'manifest.json'), 'utf8'));
  const metrics = {};
  let holdout;
  for (const [name, detail] of Object.entries({ holdout: manifest.splits.holdout, ...manifest.diagnostics })) {
    const input = await readFile(join(corpus, name + '.jsonl'));
    assert.equal(sha(input), detail.sha256, 'Frozen bytes changed: ' + name);
    const rows = loadRows(input);
    assert.equal(rows.length, detail.pairs);
    metrics[name] = { sha256: detail.sha256, prompt_only: evaluate(rows, scorePair) };
    if (name === 'holdout') holdout = rows;
  }
  const mismatches = holdout.filter(row => row.negative_type === 'receipt_mismatch');
  const swapped = mismatches.map(swapReceiptOrder);
  const input = swapped.map(row => JSON.stringify(row)).join('\n') + '\n';
  metrics.holdout.native_prefix_30 = evaluate(holdout.slice(0, 30), scorePair);
  metrics.holdout.receipt_format_shortcut = evaluate(mismatches, scoreByFormatShortcut);
  metrics.receipt_order_swapped = {
    sha256: sha(input), pairs: swapped.length, prompt_only: evaluate(swapped, scorePair),
    receipt_format_shortcut: evaluate(swapped, scoreByFormatShortcut),
    construction: 'Swap the order of the two untouched receipt excerpts; original target, candidate texts, labels, and row order are unchanged.',
    frozen_after_training_started: true,
  };
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'receipt_order_swapped.jsonl'), input, { flag: 'wx' });
  await writeFile(join(out, 'prompt-only-baseline.json'), JSON.stringify({
    scorer_scope: 'Only prompt text and candidate text; no labels, source index, network queries, or chain lookups at scoring time. Supports corpus receipt excerpts and concise assertion formats.',
    metrics,
  }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, value.prompt_only.overall]))));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
