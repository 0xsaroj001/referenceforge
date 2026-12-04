import places from '../dist/census/us-places-2026.json';
import sanctionsSnapshot from '../dist/ofac/sanctions-snapshot.json';
import { createMissionExpansion } from '../src/mission-expansion.mjs';
import { createDemandExpansion } from '../src/demand-expansion.mjs';
import { createUSPlaceResolver } from '../src/us-place-resolver.mjs';
import { createV2Worker } from './v2-worker.mjs';
import { NETWORKS } from '../src/onchain/input.mjs';
import { topDemandDescriptor } from '../tools/render-top-demand-miner.mjs';
import { getSanctionsStore } from '../src/top-demand-sanctions.mjs';
export { SanctionsStore } from './sanctions-store.mjs';

const mission = createMissionExpansion({
  gasNetworks: {
    ...NETWORKS,
    base: { ...NETWORKS.base, providers: [
      { operator: 'dRPC public', url: 'https://base.drpc.org', maxBatchItems: 3 },
      NETWORKS.base.providers[1]
    ] }
  },
  onRpcError: detail => console.warn(JSON.stringify({ service: 'ReferenceForge', event: 'gas_rpc_failure', ...detail }))
});
const demand = createDemandExpansion({ sanctionsSnapshot });

const worker = createV2Worker({
  locationResolver: createUSPlaceResolver(places),
  missionExpansion: {
    endpoints: [...mission.endpoints, ...demand.endpoints],
    handlers: { ...mission.handlers, ...demand.handlers }
  }
});

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/health' && request.method === 'GET') {
      const response = await worker.fetch(request, env);
      return Response.json({
        ...await response.json(), version: '0.8.2',
        supported_intents: topDemandDescriptor().semantics.supported_intents,
        rpc_configuration: env?.ALCHEMY_API_KEY ? 'alchemy_and_public_rpc' : 'shared_public_rpcs',
        scope: 'Hosted source-backed Provider with fifteen concrete Intent mappings. Registry admission and scoring are checked separately.'
      }, { headers: { 'cache-control': 'no-store' } });
    }
    if (new URL(request.url).pathname === '/referenceforge-top-demand-v2.yaml' && ['GET', 'HEAD'].includes(request.method)) {
      return new Response(request.method === 'HEAD' ? null : JSON.stringify(topDemandDescriptor({ baseUrl: new URL(request.url).origin }), null, 2) + '\n', {
        headers: { 'content-type': 'application/yaml; charset=utf-8', 'cache-control': 'no-store' }
      });
    }
    if (new URL(request.url).pathname === '/sanctions-status' && request.method === 'GET') {
      return Response.json(await getSanctionsStore(env.SANCTIONS_STORE).status(), {
        headers: { 'cache-control': 'no-store' }
      });
    }
    return worker.fetch(request, env);
  }
};
