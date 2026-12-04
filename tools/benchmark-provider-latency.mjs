import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { EXPANSION_ORIGIN } from './render-intent-expansion.mjs';

const [label, rawRounds = '6'] = process.argv.slice(2);
const rounds = Number(rawRounds);
if (!/^[a-z0-9-]{1,40}$/.test(label ?? '') || !Number.isInteger(rounds) || rounds < 1 || rounds > 15) {
  throw new Error('Usage: node tools/benchmark-provider-latency.mjs LABEL [ROUNDS:1..15]');
}

const samples = [
  ['tx', { chain: 'base', tx_hash: '0xfcbf679e664f439b1d83575cd77440a92c2b8969f628e7cea2850217173885ef' },
    body => body.status === 'confirmed' && body.value_eth === 0.081914 && body.evidence.transferred_value_wei === '81913861216990144'],
  ['ethereum-token-supply', { token: 'ethereum:USDC' }, body => body.total_supply > 0 && body.evidence.decimals === 6],
  ['uniswap-pool-liquidity', { pool: '0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc', chain: 'ethereum' },
    body => body.liquidity_usd > 0 && body.evidence.price_sources.length === 4]
];

const startedAt = new Date().toISOString();
const requests = [];
for (let round = 0; round < rounds; round++) {
  for (const [path, params, verify] of samples) {
    const started = performance.now();
    const result = { round: round + 1, path, success: false };
    try {
      const response = await fetch(`${EXPANSION_ORIGIN}/v2/${path}?${new URLSearchParams(params)}`, {
        redirect: 'error', signal: AbortSignal.timeout(25_000)
      });
      result.status = response.status;
      result.edge = response.headers.get('cf-ray')?.split('-').at(-1) ?? null;
      const body = await response.json();
      const verification = body.evidence?.verification;
      result.success = response.status === 200 && body.evidence?.verified_answer === true &&
        verification?.sources?.length === 2 && verify(body);
      if (result.success) {
        result.rpc_cost = verification.rpc_cost;
        result.finalized_anchor_reused = verification.finalized_anchor_reused === true;
        if (verification.recovery) result.recovery = verification.recovery;
      } else result.error = body.error?.code ?? 'INVALID_ANSWER';
    } catch (error) {
      result.error = error.name;
    }
    result.ms = Math.round(performance.now() - started);
    requests.push(result);
    console.log(result.round, path, result.success ? 'pass' : result.error, result.ms + 'ms');
  }
}

const summary = samples.map(([path]) => {
  const rows = requests.filter(row => row.path === path);
  const good = rows.filter(row => row.success);
  const times = good.map(row => row.ms).sort((a, b) => a - b);
  const median = times.length ? (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2 : null;
  return { path, passed: good.length, attempted: rows.length, successful_median_ms: median,
    max_attempt_ms: Math.max(...rows.map(row => row.ms)),
    anchor_hits: good.filter(row => row.finalized_anchor_reused).length,
    rpc_http_requests: good.map(row => row.rpc_cost.http_requests) };
});
const directory = resolve('reports/provider-submission');
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, `latency-${label}.json`), JSON.stringify({
  started_at: startedAt, origin: EXPANSION_ORIGIN, label, summary, requests
}, null, 2) + '\n');
console.table(summary);
if (requests.some(row => !row.success)) process.exitCode = 1;
