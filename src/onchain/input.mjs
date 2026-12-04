import { ServiceError } from '../errors.mjs';

export const NETWORKS = Object.freeze({
  base: { chainId: 8453n, name: 'Base', explorer: 'https://basescan.org', providers: [
    { operator: 'Base official public RPC', url: 'https://mainnet.base.org', maxBatchItems: 3 },
    { operator: 'Allnodes PublicNode', url: 'https://base-rpc.publicnode.com' }
  ] },
  'base-sepolia': { chainId: 84532n, name: 'Base Sepolia', explorer: 'https://sepolia.basescan.org', providers: [
    { operator: 'Base official public RPC', url: 'https://sepolia.base.org', maxBatchItems: 3 },
    { operator: 'Allnodes PublicNode', url: 'https://base-sepolia-rpc.publicnode.com' }
  ] }
});
export const ETHEREUM_MAINNET = Object.freeze({
  chainId: 1n, name: 'Ethereum', explorer: 'https://etherscan.io', providers: [
    { operator: 'dRPC', url: 'https://ethereum.drpc.org', maxBatchItems: 3 },
    { operator: 'Allnodes PublicNode', url: 'https://ethereum-rpc.publicnode.com' }
  ]
});
export const OPTIMISM_MAINNET = Object.freeze({
  chainId: 10n, name: 'OP Mainnet', explorer: 'https://optimistic.etherscan.io',
  reserve: { operator: 'Allnodes PublicNode', url: 'https://optimism-rpc.publicnode.com' },
  transactionReserve: { operator: 'OP Mainnet public RPC', url: 'https://mainnet.optimism.io' },
  providers: [
    { operator: 'Tenderly', url: 'https://optimism.gateway.tenderly.co' },
    { operator: 'dRPC', url: 'https://optimism.drpc.org', maxBatchItems: 3 }
  ]
});
export const ARBITRUM_ONE = Object.freeze({
  chainId: 42161n, name: 'Arbitrum One', explorer: 'https://arbiscan.io', transactionHeadSkew: 32n,
  reserve: { operator: 'Tenderly', url: 'https://arbitrum.gateway.tenderly.co' },
  providers: [
    { operator: 'Arbitrum public RPC', url: 'https://arb1.arbitrum.io/rpc', maxBatchItems: 3 },
    { operator: 'dRPC', url: 'https://arbitrum.drpc.org', maxBatchItems: 3 }
  ]
});

// Circle's issuer-published contracts. A ticker is never resolved from a
// search result or a contract's self-reported metadata alone.
export const USDC_CONTRACTS = Object.freeze({
  ethereum: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  base: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  optimism: '0x0b2c639c533813f4aa9d7837caf62653d097ff85',
  arbitrum: '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
});
// Tether's issuer-published native Ethereum USD₮ contract.
export const ETHEREUM_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7';
export const WETH_CONTRACTS = Object.freeze({
  ethereum: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  base: '0x4200000000000000000000000000000000000006',
  optimism: '0x4200000000000000000000000000000000000006',
  arbitrum: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1'
});
const walletTokens = {
  USDC: { decimals: '6', contracts: USDC_CONTRACTS },
  USDT: { decimals: '6', contracts: { ethereum: ETHEREUM_USDT } },
  WETH: { decimals: '18', contracts: WETH_CONTRACTS },
  DAI: { decimals: '18', contracts: { ethereum: '0x6b175474e89094c44da98b954eedeac495271d0f' } },
  LINK: { decimals: '18', contracts: { ethereum: '0x514910771af9ca656af840dff83e8264ecf986ca' } }
};

export function pinnedWalletToken(chain, contract) {
  if (typeof contract !== 'string') return undefined;
  for (const [symbol, { decimals, contracts }] of Object.entries(walletTokens)) {
    if (contracts[chain] === contract) return { symbol, decimals };
  }
}

export function issuerTokenSymbol(chain, contract) {
  if (typeof contract !== 'string') return undefined;
  if (Object.hasOwn(USDC_CONTRACTS, chain) && USDC_CONTRACTS[chain] === contract) return 'USDC';
  if (chain === 'ethereum' && contract === ETHEREUM_USDT) return 'USDT';
  return undefined;
}
export function networksForEnv(env = {}) {
  if (!env.ALCHEMY_API_KEY) return NETWORKS;
  if (typeof env.ALCHEMY_API_KEY !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(env.ALCHEMY_API_KEY)) fail('RPC_CONFIGURATION','Configured Alchemy key has an invalid format',503);
  return Object.fromEntries(Object.entries(NETWORKS).map(([name,network])=>[name,{...network,providers:[
    {operator:'Alchemy account RPC',url:`https://${name==='base'?'base-mainnet':'base-sepolia'}.g.alchemy.com/v2`,headers:{Authorization:'Bearer '+env.ALCHEMY_API_KEY},maxBatchItems:3},
    network.providers[1]
  ]}]));
}
export function fail(code, message, status = 422) { throw new ServiceError(code, message, status); }
export function address(value, field = 'address') {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) fail('INVALID_ADDRESS', `${field} must be a 20-byte hex address`);
  return value.toLowerCase();
}
export function hash(value, field = 'tx_hash') {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value)) fail('INVALID_HASH', `${field} must be a 32-byte hex hash`);
  return value.toLowerCase();
}
export function uint(value, field = 'amount') {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(value) || BigInt(value) >= 2n ** 256n) fail('INVALID_INTEGER', `${field} must be an exact unsigned decimal string within uint256`);
  return value;
}
export function networkName(value, networks = NETWORKS) {
  const label=typeof value==='string'?value.trim().toLowerCase().replace(/[ _]+/g,'-'):String(value);
  const id = /^eip155:([1-9][0-9]*)$/.exec(label)?.[1] ?? label;
  const name = ({ '8453': 'base', '84532': 'base-sepolia', '0x2105':'base', '0x14a34':'base-sepolia', 'base-mainnet':'base',
    '1': 'ethereum', '0x1': 'ethereum', eth: 'ethereum', 'ethereum-mainnet': 'ethereum',
    '10': 'optimism', '0xa': 'optimism', op: 'optimism', 'op-mainnet': 'optimism', 'optimism-mainnet': 'optimism',
    '42161': 'arbitrum', '0xa4b1': 'arbitrum', 'arbitrum-one': 'arbitrum', 'arbitrum-mainnet': 'arbitrum',
    '137': 'polygon', '0x89': 'polygon', 'polygon-pos': 'polygon', 'polygon-mainnet': 'polygon', matic: 'polygon',
    '56': 'bsc', '0x38': 'bsc', 'bnb-smart-chain': 'bsc', 'binance-smart-chain': 'bsc', 'bsc-mainnet': 'bsc' })[id] ?? label;
  if (!Object.hasOwn(networks, name)) fail('UNSUPPORTED_CHAIN', 'Supported chains: ' + Object.keys(networks).join(', ') + '.');
  return name;
}
function checkKeys(p, allowed) {
  if (!p || Array.isArray(p) || typeof p !== 'object') fail('INVALID_PARAMETER', 'Expected a parameter object');
  if (Object.keys(p).some(k => !allowed.includes(k))) fail('UNSUPPORTED_PARAMETER', 'Unknown parameters are refused; RPC URLs and free-form questions are not accepted');
}
export function parseTransfer(p) {
  checkKeys(p, ['chain', 'tx_hash', 'asset', 'token', 'expected_from', 'expected_to', 'expected_amount', 'min_confirmations']);
  if (!['native', 'erc20'].includes(p.asset)) fail('UNSUPPORTED_ASSET', 'Supply asset=native or asset=erc20. Internal ETH transfers, NFTs and bridge settlement are unsupported');
  if (p.asset === 'native' && p.token !== undefined) fail('CONFLICTING_PARAMETER', 'token is valid only for asset=erc20');
  const confirmations = String(p.min_confirmations ?? '1');
  if (!/^[1-9][0-9]{0,5}$/.test(confirmations) || BigInt(confirmations) > 100000n) fail('INVALID_CONFIRMATIONS', 'min_confirmations must be between 1 and 100000 L2 blocks');
  return { chain: networkName(p.chain), tx_hash: hash(p.tx_hash), asset: p.asset,
    ...(p.asset === 'erc20' ? { token: address(p.token, 'token') } : {}),
    ...(p.expected_from !== undefined ? { expected_from: address(p.expected_from, 'expected_from') } : {}),
    ...(p.expected_to !== undefined ? { expected_to: address(p.expected_to, 'expected_to') } : {}),
    ...(p.expected_amount !== undefined ? { expected_amount: uint(p.expected_amount, 'expected_amount') } : {}),
    min_confirmations: confirmations };
}
export function parseMetric(p, networks = NETWORKS) {
  checkKeys(p, ['chain', 'metric', 'tx_hash', 'address', 'token', 'block']);
  if (!['native_balance', 'erc20_balance', 'transaction', 'gas', 'logs'].includes(p.metric)) fail('UNSUPPORTED_METRIC', 'Supported metrics: native_balance, erc20_balance, transaction, gas, logs');
  const chain = networkName(p.chain, networks);
  if (['transaction', 'gas', 'logs'].includes(p.metric)) {
    if (p.address !== undefined || p.token !== undefined || p.block !== undefined) fail('CONFLICTING_PARAMETER', 'Transaction metrics use the transaction inclusion block; do not supply block/address/token');
    return { chain, metric: p.metric, tx_hash: hash(p.tx_hash) };
  }
  if (p.tx_hash !== undefined || p.metric === 'native_balance' && p.token !== undefined) fail('CONFLICTING_PARAMETER', 'Inapplicable transaction/token input');
  let block = p.block ?? 'safe';
  if (!['safe', 'finalized'].includes(block)) {
    const decimal = typeof block === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(block);
    const hexadecimal = typeof block === 'string' && /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]{0,15})$/.test(block);
    if (!(decimal || hexadecimal) || BigInt(block) >= 2n ** 64n) fail('INVALID_BLOCK', 'block must be safe, finalized or an exact uint64 block number string; latest and pending are not accepted for state reads');
    block = '0x' + BigInt(block).toString(16);
  }
  return { chain, metric: p.metric, address: address(p.address), block,
    ...(p.metric === 'erc20_balance' ? { token: address(p.token, 'token') } : {}) };
}
export const isEnsName = value => typeof value === 'string' && value.length <= 256 && /\.eth$/i.test(value);

export function resolveWalletToken(value, chain) {
  const pin = walletTokens[value.toUpperCase()]?.contracts;
  if (pin && Object.hasOwn(pin, chain)) return pin[chain];
  if (!/^0x/i.test(value)) fail('UNSUPPORTED_TOKEN_SYMBOL', 'Supply a token contract address or a supported USDC, USDT, WETH, DAI or LINK symbol for this chain.');
  return address(value, 'token');
}

export function parseWallet(p, networks = NETWORKS, allowEns = false) {
  checkKeys(p, ['chain', 'address', 'asset', 'token']);
  const asset = p.asset ?? (p.token === undefined ? 'native' : 'erc20');
  if (!['native', 'erc20'].includes(asset)) fail('UNSUPPORTED_ASSET', 'Wallet balances support native ETH or an ERC-20 contract');
  if (asset === 'native' && p.token !== undefined) fail('CONFLICTING_PARAMETER', 'token is valid only for ERC-20 balances');
  const chain = networkName(p.chain, networks);
  return { chain, address: allowEns && chain === 'ethereum' && isEnsName(p.address) ? p.address : address(p.address),
    metric: asset === 'native' ? 'native_balance' : 'erc20_balance', block: 'current',
    ...(asset === 'erc20' ? { token: address(p.token, 'token') } : {}) };
}
