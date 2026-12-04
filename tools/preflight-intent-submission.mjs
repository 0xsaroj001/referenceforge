import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Interface } from 'ethers';
import { boundedText } from '../src/onchain/rpc.mjs';
import { bytesHash } from './lib/v2-validation.mjs';
import { V2_DEPLOYMENT, V2_READ_ABI } from './verify-v2-deployment.mjs';
import { expansionDescriptor, expansionYaml, EXPANSION_ORIGIN, EXPANSION_YAML_PATH } from './render-intent-expansion.mjs';

const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === '--hosted'), 'Use optional --hosted');
const directory = resolve(import.meta.dirname, '../reports/provider-submission');
const wallet = V2_DEPLOYMENT.owner.toLowerCase();
const descriptor = expansionDescriptor();
const intents = descriptor.semantics.supported_intents;
const yaml = expansionYaml();
const yamlUrl = EXPANSION_ORIGIN + EXPANSION_YAML_PATH;
const hash = bytesHash(yaml);
const node = 'https://devnode.telegraphprotocol.com';
// The 17 November Diamond uses Sepolia test USDC for miner bonds.
const registry = '0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b';
const expectedUsdc = '0xcc194e1a843B658526D0D5C431f670028582Ae17';
const actualHosted = args.includes('--hosted');

async function publicResponse(url, options) {
  const signal = AbortSignal.timeout(12_000);
  const response = await fetch(url, { ...options, signal, redirect: 'error' });
  assert.equal(response.status, 200, url);
  return boundedText(response, 2_097_152, signal);
}

if (actualHosted) {
  const acceptance = JSON.parse(await readFile(resolve(directory, 'hosted-acceptance.json'), 'utf8'));
  const answered = new Set(acceptance.checked.filter(row => row.passed && row.expected_status === 200).map(row => row.intent));
  assert(acceptance.hosted && acceptance.origin === EXPANSION_ORIGIN &&
    acceptance.descriptor_sha256 === hash && acceptance.contract_passes === intents.length && acceptance.checked.every(row => row.passed) &&
    answered.size === intents.length && intents.every(intent => answered.has(intent)),
  'Run the current full hosted acceptance check first');
  const age = Date.now() - Date.parse(acceptance.checked_at);
  assert(age >= 0 && age < 3_600_000, 'Hosted evidence expired');
  assert.equal(await publicResponse(yamlUrl), yaml);
}

const history = JSON.parse(await publicResponse(node + '/miner-dispatcher/miners/address/' + wallet + '/yamls'));
const registrations = [...new Set(history.yamls.filter(row => row.slug === descriptor.slug &&
  row.activation_status === 'active').map(row => row.registration_id))];
const candidates = await Promise.all(registrations.map(async id =>
  JSON.parse(await publicResponse(node + '/api/miners/' + id)).miner));
const active = candidates.filter(miner => miner?.activation_status === 'active' && miner.slug === descriptor.slug);
assert.equal(active.length, 1, 'Expected one active ReferenceForge record');
const [current] = active;
assert.equal(current.miner_address.toLowerCase(), wallet);
assert.equal(current.fee_address.toLowerCase(), wallet);
assert(current.supported_intents.every(intent => intents.includes(intent)), 'Active Intent coverage changed');

let rpcId = 0;
const rpcOrigins = [V2_DEPLOYMENT.rpc, 'https://sepolia.drpc.org'];
async function rpc(method, params = []) {
  const id = ++rpcId;
  let last;
  for (const url of rpcOrigins) {
    try {
      const data = JSON.parse(await publicResponse(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
      }));
      assert.equal(data.id, id);
      if (data.error) {
        const error = new Error('Ethereum RPC returned an error.');
        error.rpcData = data.error.data;
        error.rpcError = true;
        throw error;
      }
      assert(Object.hasOwn(data, 'result'));
      return data.result;
    } catch (error) {
      if (error.rpcError) throw error;
      last = error;
    }
  }
  throw last;
}

assert.equal(BigInt(await rpc('eth_chainId')), 11155111n);
const block = await rpc('eth_blockNumber');
const read = async (name, args = [], to = registry) => V2_READ_ABI.decodeFunctionResult(name,
  await rpc('eth_call', [{ to, data: V2_READ_ABI.encodeFunctionData(name, args) }, block]));
const [mine, catalogue, usdc, quote] = await Promise.all([
  read('getMiner', [current.registration_id]), read('getCanonicalIntentsWithDescriptions'), read('usdcToken'), read('quoteMinerBond', [intents.length])
]);
assert(mine.active && mine.owner.toLowerCase() === wallet && mine.feeAddress.toLowerCase() === wallet);
assert.equal(mine.yamlUrl, current.yaml_url);
assert.equal(mine.yamlHash.slice(2), current.yaml_hash.replace(/^0x/, ''));
assert.deepEqual([...mine.supportedIntents].sort(), [...current.supported_intents].sort());
assert(intents.every(intent => catalogue[0].includes(intent)), 'On-chain canonical catalogue does not contain all proposed Intents');
assert.equal(usdc[0], expectedUsdc);
assert.equal(quote[0], quote[1], 'Unexpected bond denomination for the live USDC Diamond');
const [balance, allowance] = await Promise.all([read('balanceOf', [wallet], usdc[0]), read('allowance', [wallet, registry], usdc[0])]);
const report = {
  checked_at: new Date().toISOString(), onchain_block: block, chain_id: 11155111, current_registration_id: current.registration_id,
  registry, owner: wallet, current_fee_address: current.fee_address, current_min_price_usdc_raw: String(mine.minPriceUsdc),
  mapped_intents: intents.length, new_intents: intents.filter(intent => !current.supported_intents.includes(intent)),
  intended_yaml_url: yamlUrl, descriptor_sha256: hash, hosted_bytes_verified: actualHosted,
  test_usdc_token: usdc[0], owner_balance_usdc_raw: String(balance[0]), owner_allowance_usdc_raw: String(allowance[0]),
  full_bond_quote_usdc_raw: String(quote[1]),
  scope: 'Read-only Ethereum call. The registry does not fetch the YAML during the transaction simulation.'
};

const update = new Interface([
  'function updateMiner(uint256,string,bytes32,address,uint256,string[])',
  'error ERC20InsufficientAllowance(address,uint256,uint256)',
  'error ERC20InsufficientBalance(address,uint256,uint256)'
]);
const tx = { from: wallet, to: registry, data: update.encodeFunctionData('updateMiner',
  [current.registration_id, yamlUrl, hash, current.fee_address, mine.minPriceUsdc, intents]) };
try {
  await rpc('eth_call', [tx, block]);
  report.update_simulation = { performed: true, passed: true };
} catch (error) {
  let parsed;
  try { if (typeof error.rpcData === 'string') parsed = update.parseError(error.rpcData); } catch {}
  report.update_simulation = { performed: true, passed: false, error: parsed?.name ?? error.message,
    ...(parsed?.name === 'Error' ? { reason: parsed.args[0] } : {}),
    ...(parsed?.name.startsWith('ERC20Insufficient') ? {
      available_usdc_raw: String(parsed.args[1]), needed_usdc_raw: String(parsed.args[2])
    } : {}) };
}
await mkdir(directory, { recursive: true });
await writeFile(resolve(directory, 'sepolia-usdc-preflight.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ...report, new_intents: report.new_intents.length }, null, 2));
