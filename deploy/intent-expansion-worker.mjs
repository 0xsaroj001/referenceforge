import places from '../dist/census/us-places-2026.json';
import { submissionExpansion } from '../src/intent-expansion.mjs';
import { createUSPlaceResolver } from '../src/us-place-resolver.mjs';
import { ARBITRUM_ONE, ETHEREUM_MAINNET, NETWORKS, OPTIMISM_MAINNET } from '../src/onchain/input.mjs';
import { prepareEthereumName } from '../src/onchain/ens.mjs';
import { expansionDescriptor, expansionYaml, COMPACT_PORTFOLIO_YAML_PATH, EXPANSION_YAML_PATH, LEGACY_PORTFOLIO_YAML_PATH, PORTFOLIO_YAML_PATH } from '../tools/render-intent-expansion.mjs';
import { createV2Worker } from './v2-worker.mjs';

const version = '0.11.35';
const configuration = expansionDescriptor();
const portfolio = { portfolio: true };
const candidate = expansionDescriptor(undefined, portfolio);
const contractsByPath = new Map(candidate.endpoints.map(({ path, params, intents }) => [path, {
  requiredInputs: params.query.required.map(param => param.name),
  outputFields: Object.keys(candidate.intent_mapping[intents[0]].output)
}]));
const ethereum = { ...ETHEREUM_MAINNET, transactionReserve: ETHEREUM_MAINNET.providers[1], providers: [
  ETHEREUM_MAINNET.providers[0], { operator: 'Alchemy public', url: 'https://eth-mainnet.g.alchemy.com/public', maxBatchItems: 3 }
] };
const polygonGas = {
  chainId: 137n, reserve: { operator: 'Tenderly', url: 'https://tenderly.rpc.polygon.community' },
  providers: [
    { operator: 'dRPC', url: 'https://polygon.drpc.org', maxBatchItems: 3 },
    { operator: 'Allnodes PublicNode', url: 'https://polygon.publicnode.com' }
  ]
};
const bscGas = {
  chainId: 56n, reserve: { operator: 'BNB Chain public RPC', url: 'https://bsc-dataseed.bnbchain.org' },
  providers: [
    { operator: 'NodeReal', url: 'https://bsc.nodereal.io' },
    { operator: 'Blockmachine', url: 'https://rpc-bnb.blockmachine.io' }
  ]
};
const worker = createV2Worker({
  contractsByPath,
  locationResolver: createUSPlaceResolver(places, { allowFlexible: true }),
  walletResponseDecimals: 6,
  roundCanonicalAmounts: true,
  forecastContractV4: true,
  weatherForecastMaxHours: 144,
  useCurrentCoreContracts: true,
  prepareWalletName: prepareEthereumName,
  numericSourceTimeoutMs: 20_000,
  onchainTimeouts: { rpcTimeoutMs: 4500, requestTimeoutMs: 11_000, txFirstAttemptMs: 2000 },
  publicOnchainNetworks: {
    ...NETWORKS, ethereum, optimism: OPTIMISM_MAINNET, arbitrum: ARBITRUM_ONE,
    base: { ...NETWORKS.base, transactionReserve: NETWORKS.base.providers[0], providers: [
      { operator: 'Alchemy public', url: 'https://base-mainnet.g.alchemy.com/public', maxBatchItems: 3 },
      { operator: 'dRPC', url: 'https://base.drpc.org', maxBatchItems: 3 }
    ] }
  },
  missionExpansion: submissionExpansion({ ...portfolio, finalizedAnchorTtlMs: 20_000,
    ethereumRpcProviders: ethereum.providers, gasNetworks: {
      ...NETWORKS, ethereum: { ...ethereum, reserve: ETHEREUM_MAINNET.providers[1] },
      optimism: OPTIMISM_MAINNET, arbitrum: ARBITRUM_ONE, polygon: polygonGas, bsc: bscGas
    } })
});
const intents = configuration.semantics.supported_intents;
const endpoints = configuration.endpoints.map(endpoint => endpoint.path);
const descriptors = new Map([[EXPANSION_YAML_PATH, expansionYaml()], [PORTFOLIO_YAML_PATH, expansionYaml(portfolio)],
  [COMPACT_PORTFOLIO_YAML_PATH, expansionYaml({ ...portfolio, compact: true })],
  [LEGACY_PORTFOLIO_YAML_PATH, expansionYaml({ ...portfolio, legacyPortfolio: true })]]);

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (descriptors.has(path) && ['GET', 'HEAD'].includes(request.method)) {
      return new Response(request.method === 'HEAD' ? null : descriptors.get(path), {
        headers: { 'content-type': 'application/yaml; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
      });
    }
    if (path === '/health' && request.method === 'GET') {
      return Response.json({ status: 'ok', version, supported_intents: intents, endpoints,
        registry_status_checked_by_health: false }, { headers: { 'cache-control': 'no-store' } });
    }
    if (path === '/health/portfolio' && request.method === 'GET') {
      return Response.json({ status: 'ok', version, supported_intents: candidate.semantics.supported_intents,
        endpoints: candidate.endpoints.map(endpoint => endpoint.path), registry_status_checked_by_health: false },
      { headers: { 'cache-control': 'no-store' } });
    }
    if (!contractsByPath.has(path)) {
      return Response.json({ error: { code: 'NOT_FOUND' } }, { status: 404, headers: { 'cache-control': 'no-store' } });
    }
    return worker.fetch(request, env);
  }
};
