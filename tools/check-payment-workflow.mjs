import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { ETHEREUM_MAINNET, NETWORKS, address, hash, networkName, uint } from '../src/onchain/input.mjs';
import { checkPayment } from '../src/onchain/payment.mjs';
import { boundedText } from '../src/onchain/rpc.mjs';
import { EXPANSION_ORIGIN } from './render-intent-expansion.mjs';

const { values } = parseArgs({ options: {
  local: { type: 'boolean' }, chain: { type: 'string' }, tx: { type: 'string' }, recipient: { type: 'string' },
  payer: { type: 'string' }, token: { type: 'string' }, 'amount-raw': { type: 'string' }
} });
const chain = networkName(values.chain, { ...NETWORKS, ethereum: ETHEREUM_MAINNET });
const root = resolve(import.meta.dirname, '..');
const expected = {
  chain, tx_hash: hash(values.tx), recipient: address(values.recipient, 'recipient'),
  amount_raw: uint(values['amount-raw'], 'amount-raw'),
  ...(values.token === undefined ? {} : { token: address(values.token, 'token') }),
  ...(values.payer === undefined ? {} : { payer: address(values.payer, 'payer') })
};

let worker;
if (values.local) {
  const config = JSON.parse(await readFile(resolve(root, 'deploy/intent-expansion.wrangler.jsonc'), 'utf8'));
  const entry = 'intent-expansion.mjs';
  const bundle = await build({ entryPoints: [resolve(root, 'deploy', config.main)], bundle: true,
    write: false, format: 'esm', platform: 'browser', external: ['node:*'] });
  worker = new Miniflare({ workers: [{ config: { name: 'local-payment-workflow', compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags, manifest: { mainModule: entry, modules: { [entry]: { type: 'esm', contents: bundle.outputFiles[0].text } } } } }] });
}

try {
  async function request(path, params) {
    const url = new URL(path, worker ? 'http://127.0.0.1' : EXPANSION_ORIGIN);
    url.search = new URLSearchParams(params);
    const signal = AbortSignal.timeout(15_000);
    const started = performance.now();
    const response = worker ? await worker.dispatchFetch(url.toString(), { signal }) : await fetch(url, { signal, redirect: 'error' });
    const body = JSON.parse(await boundedText(response, 2_097_152, signal));
    return { status: response.status, elapsed_ms: Math.round(performance.now() - started),
      request_id: response.headers.get('x-referenceforge-request-id'), body };
  }
  const [gas, tx] = await Promise.allSettled([
    request('/v2/gas-price', { chain }), request('/v2/tx', { chain, tx_hash: expected.tx_hash })
  ]);
  assert.equal(tx.status, 'fulfilled', tx.reason?.message);
  const payment = checkPayment(tx.value.body, expected);
  const gasBody = gas.value?.body;
  const report = { checked_at: new Date().toISOString(), mode: worker ? 'local Worker' : 'public direct HTTP',
    expected, gas: { http_status: gas.value?.status, error: gasBody?.error?.code ?? gas.reason?.message,
      gas_price_gwei: gasBody?.gas_price_gwei, transfer_fee_usd: gasBody?.transfer_fee_usd, as_of: gasBody?.as_of,
      interpretation: gasBody?.interpretation, usd_estimate: gasBody?.evidence?.usd_estimate },
    transaction: { http_status: tx.value.status, error: tx.value.body.error?.code, request_id: tx.value.request_id,
      elapsed_ms: tx.value.elapsed_ms }, payment };
  const directory = resolve(root, 'reports/provider-acceptance');
  await mkdir(directory, { recursive: true });
  const reportPath = resolve(directory, `payment-${report.checked_at.replaceAll(':', '-')}-${randomUUID().slice(0, 8)}.json`);
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ ...report, report_path: reportPath }, null, 2));
  if (payment.verdict !== 'matched') process.exitCode = 1;
} finally {
  await worker?.dispose();
}
