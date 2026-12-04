import { demandRoute, inputText, parameter, refuse, sourceCheck } from './demand-sources.mjs';
import { ETHEREUM_USDT, USDC_CONTRACTS } from './onchain/input.mjs';

const tvlProtocols = new Set(['aave-v3', 'compound-v3', 'lido']);
// Pinned DefiLlama market identities. Native USDC and the bridged asset
// can share an index symbol, so select the market by contract at review time.
const aaveMarkets = new Map([
  ['ethereum:USDC', ['aa70268e-4b52-42bf-a116-608b370f9501', USDC_CONTRACTS.ethereum]],
  ['ethereum:USDT', ['f981a304-bb6c-45b8-b0c5-fd2f515ad23a', ETHEREUM_USDT]],
  ['ethereum:WETH', ['e880e828-ca59-4ec6-8d4f-27182a4dc23d', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2']],
  ['base:USDC', ['7e0661bf-8cf3-45e6-9424-31916d4c7b84', USDC_CONTRACTS.base]],
  ['arbitrum:USDC', ['d9fa8e14-0447-4207-9ae8-7810199dfa1f', USDC_CONTRACTS.arbitrum]]
]);
const yieldChainAliases = new Map([
  ['eth', 'ethereum'], ['ethereum mainnet', 'ethereum'], ['eip155:1', 'ethereum'],
  ['base mainnet', 'base'], ['eip155:8453', 'base'],
  ['arbitrum one', 'arbitrum'], ['eip155:42161', 'arbitrum']
]);

async function tvl({ protocol }, { read, answer }) {
  const slug = inputText(protocol, 'DefiLlama protocol slug').toLowerCase();
  if (!tvlProtocols.has(slug)) refuse('UNSUPPORTED_PROTOCOL', 'Use aave-v3, compound-v3, or lido.');
  const { data, source } = await read('https://api.llama.fi/tvl/' + slug, { limit: 256 });
  sourceCheck(Number.isFinite(data) && data > 0 && data <= 10_000_000_000_000);
  return answer({
    protocol_or_chain: slug, tvl_usd: data, as_of: source.fetched_at
  }, { scope: 'DefiLlama total protocol TVL across chains. as_of is retrieval time; the endpoint supplies no observation timestamp.' }, [source]);
}

async function supplyYield({ project, symbol, chain }, { read, answer, now }) {
  const protocol = inputText(project, 'lending protocol').toLowerCase().replace(/[ _]+/g, '-');
  const rawChain = inputText(chain, 'chain').toLowerCase().replace(/\s+/g, ' ');
  const network = yieldChainAliases.get(rawChain) ?? rawChain;
  const asset = inputText(symbol, 'pool asset').toUpperCase();
  const market = protocol === 'aave-v3' && aaveMarkets.get(network + ':' + asset);
  if (!market) refuse('UNSUPPORTED_POOL', 'Use Aave V3 with USDC, USDT or WETH on Ethereum, or native USDC on Base or Arbitrum One.');
  const [poolId, underlying] = market;
  const { data, source } = await read('https://yields.llama.fi/chart/' + poolId, { limit: 512_000 });
  sourceCheck(data?.status === 'success' && Array.isArray(data.data) && data.data.length > 0);
  const latest = data.data.at(-1), observed = Date.parse(latest?.timestamp);
  sourceCheck(Number.isFinite(observed) && observed <= now() && Number.isFinite(latest.apyBase) &&
    latest.apyBase >= 0 && latest.apyBase <= 1000);
  if (now() - observed > 36 * 3_600_000) refuse('STALE_YIELD_SNAPSHOT', 'The pool yield snapshot is older than 36 hours.', 503);
  if (data.data.some(row => Date.parse(row?.timestamp) > observed)) sourceCheck(false);
  return answer({
    supply_apy: Number((latest.apyBase * 100).toFixed(6))
  }, { scope: 'Published base supply APY in basis points from the identified Aave V3 market. Incentives are excluded.' }, [source], {
    pool_id: poolId, project: protocol, chain: network, asset, underlying_token: underlying,
    observed_at: new Date(observed).toISOString(), source_base_apy_percent: latest.apyBase
  });
}

export const defiEndpoints = [
  demandRoute('TVL_LOOKUP_GENERAL', 'protocol-tvl', [3, 3],
    'DefiLlama total USD TVL across chains for one of three supported DeFi protocols.',
    [parameter('protocol', 'Use the exact DefiLlama slug: aave-v3, compound-v3 or lido.')],
    { protocol_or_chain: null, tvl_usd: 'USD', as_of: null }, tvl, ['chain_tvl_usd']),
  demandRoute('CRYPTO_YIELD_RATE_GENERAL', 'supply-yield', [3, 3],
    'Base supply APY for a pinned Ethereum Aave V3 USDC pool, quoted in basis points.',
    [parameter('project', 'Use aave-v3.'), parameter('symbol', 'Use USDC.'), parameter('chain', 'Use Ethereum.')],
    { supply_apy: 'basis points' }, supplyYield)
];
