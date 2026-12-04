import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Interface, JsonRpcProvider } from 'ethers';
import { V2_DEPLOYMENT, V2_READ_ABI } from './verify-v2-deployment.mjs';
import { topDemandDescriptor } from './render-top-demand-miner.mjs';

assert.equal(process.argv.length, 3, 'Pass the successful hosted acceptance.json path');
const acceptance = JSON.parse(await readFile(process.argv[2], 'utf8'));
const origin = 'https://referenceforge-ready.sarojyadav123001.workers.dev';
assert(acceptance.pass && acceptance.deployed && acceptance.hosted_origin === origin, 'A successful hosted batch is required');
const healthResponse = await fetch(origin + '/health', { signal: AbortSignal.timeout(10_000), redirect: 'error' });
assert.equal(healthResponse.status, 200);
const health = await healthResponse.json();
assert.equal(health.version, acceptance.hosted_build, 'Rerun acceptance against the current Worker build');
assert.equal(health.rpc_configuration, acceptance.hosted_rpc_configuration, 'Rerun acceptance with the current RPC configuration');
const checkedAt = Date.parse(acceptance.checked_at);
assert(checkedAt <= Date.now() && Date.now() - checkedAt < 60 * 60 * 1000, 'Rerun the hosted checks before owner review');
const yamlUrl = origin + '/referenceforge-top-demand-v2.yaml';
const response = await fetch(yamlUrl, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
assert.equal(response.status, 200);
const bytes = await response.text();
const descriptor = topDemandDescriptor({ baseUrl: origin });
assert.equal(bytes, JSON.stringify(descriptor, null, 2) + '\n');
const hash = '0x' + createHash('sha256').update(bytes).digest('hex');
assert.equal(hash, acceptance.descriptor_sha256);
const status = await (await fetch(origin + '/sanctions-status', { signal: AbortSignal.timeout(10_000) })).json();
assert(status.available && status.last_refresh?.status === 'refreshed', 'A successful hosted automatic sanctions refresh is required');
const indexed = await (await fetch('https://devnode.telegraphprotocol.com/api/miners/4889', { signal: AbortSignal.timeout(10_000) })).json();
const owner = '0xfec66e0f5c64296ff190edced88c781eeedfd9d3';
assert.equal(indexed.miner?.activation_status, 'active');
assert.equal(indexed.miner.miner_address.toLowerCase(), owner);
const provider = new JsonRpcProvider(V2_DEPLOYMENT.rpc, undefined, { batchMaxCount: 1, cacheTimeout: -1 });
const update = new Interface(['function updateMiner(uint256,string,bytes32,address,uint256,string[])']);
try {
  assert.equal(BigInt(await provider.send('eth_chainId', [])), 11155111n);
  const block = await provider.send('eth_blockNumber', []);
  const read = async (name, args = [], to = V2_DEPLOYMENT.registry) => V2_READ_ABI.decodeFunctionResult(name,
    await provider.send('eth_call', [{ to, data: V2_READ_ABI.encodeFunctionData(name, args) }, block]));
  const [miner, catalogue, token, quote] = await Promise.all([
    read('getMiner', [4889]), read('getCanonicalIntentsWithDescriptions'), read('machinaToken'), read('quoteMinerBond', [15])
  ]);
  assert(miner[3] && miner[0].toLowerCase() === owner && miner[5].toLowerCase() === owner, 'On-chain owner or active registration changed');
  assert.equal(miner[1], indexed.miner.yaml_url);
  assert.equal(miner[2].slice(2), indexed.miner.yaml_hash.replace(/^0x/, ''));
  assert(descriptor.semantics.supported_intents.every(intent => catalogue[0].includes(intent)));
  const [balance, allowance] = await Promise.all([
    read('balanceOf', [owner], token[0]), read('allowance', [owner, V2_DEPLOYMENT.registry], token[0])
  ]);
  const transaction = {
    from: owner, to: V2_DEPLOYMENT.registry, chainId: 11155111,
    data: update.encodeFunctionData('updateMiner', [4889, yamlUrl, hash, owner, miner[6], descriptor.semantics.supported_intents])
  };
  let simulation;
  try {
    const result = await provider.send('eth_call', [{ from: transaction.from, to: transaction.to, data: transaction.data }, block]);
    simulation = { success: true, result };
  } catch (error) {
    const errors = new Interface([
      'error ERC20InsufficientAllowance(address spender,uint256 allowance,uint256 needed)',
      'error ERC20InsufficientBalance(address sender,uint256 balance,uint256 needed)'
    ]);
    const data = error.data ?? error.info?.error?.data;
    let decoded;
    try {
      if (typeof data === 'string' && /^0x[0-9a-f]{8,}$/i.test(data)) decoded = errors.parseError(data);
    } catch {}
    simulation = decoded ? { success: false, error: decoded.name, available_wei: String(decoded.args[1]), needed_wei: String(decoded.args[2]) }
      : { success: false, error: 'UPDATE_SIMULATION_REVERTED' };
  }
  const report = {
    checked_at: new Date().toISOString(), block, current_registration: 4889, yaml_url: yamlUrl, yaml_sha256: hash,
    intents: descriptor.semantics.supported_intents, transaction,
    token: token[0], owner_balance_wei: String(balance[0]), allowance_wei: String(allowance[0]),
    full_bond_quote_wei: String(quote[1]), simulation, read_only: true, signed: false, submitted: false
  };
  const directory = resolve('reports/top-demand-owner');
  await mkdir(directory, { recursive: true });
  await writeFile(resolve(directory, 'review.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  provider.destroy();
}
