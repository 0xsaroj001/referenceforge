#!/usr/bin/env node
// Full per-epoch score history of one miner from the public explorer feed, summarised per Intent and per epoch.
//   node tools/leaderboard-history.mjs [slug=referenceforge-numeric] [outFile]
// The feed is paged 100 rows at a time; rows carry rank, score and the miner's own failure_reason.
import { writeFileSync } from 'node:fs';

const slug = process.argv[2] ?? 'referenceforge-numeric';
const outFile = process.argv[3];
const feed = offset => `https://anjoman.ai/api/explorer/scores?miner=${encodeURIComponent(slug)}&limit=100&offset=${offset}`;

const rows = [];
for (let offset = 0, total = Infinity; offset < total; offset += 100) {
  const page = await (await fetch(feed(offset), { signal: AbortSignal.timeout(40_000) })).json();
  total = page.total ?? 0;
  if (!page.scores?.length) break;
  rows.push(...page.scores);
}
if (outFile) writeFileSync(outFile, JSON.stringify(rows));

const perEpoch = new Map();
for (const row of rows) perEpoch.set(row.epoch_id, (perEpoch.get(row.epoch_id) ?? 0) + 1);
const epochs = [...perEpoch.keys()].sort((a, b) => a - b);
console.log(`${slug}: ${rows.length} rows, epochs ${epochs[0]}..${epochs.at(-1)}`);
console.log('intents scored per epoch:', epochs.slice(-30).map(epoch => `${epoch}:${perEpoch.get(epoch)}`).join(' '));

const perIntent = new Map();
for (const row of rows) (perIntent.get(row.intent_id) ?? perIntent.set(row.intent_id, []).get(row.intent_id)).push(row);
const lastEpoch = epochs.at(-1);
console.log('\nintent | last scored epoch | rows | failures | best rank | mean score over its last 10 rows');
for (const [intent, list] of [...perIntent].sort((a, b) => Math.max(...b[1].map(r => r.epoch_id)) - Math.max(...a[1].map(r => r.epoch_id)))) {
  list.sort((a, b) => a.epoch_id - b.epoch_id);
  const recent = list.slice(-10);
  const mean = recent.reduce((sum, row) => sum + row.score, 0) / recent.length;
  const last = list.at(-1).epoch_id;
  console.log(`${intent.padEnd(36)} ${String(last).padEnd(4)}${last < lastEpoch - 3 ? ' (no longer scored)' : ''} rows ${list.length} fail ${list.filter(r => r.failure_reason).length} best #${Math.min(...list.map(r => r.rank))} mean ${mean.toFixed(3)}`);
}
