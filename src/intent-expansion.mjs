import { createDemandExpansion } from './demand-expansion.mjs';
import { createMissionExpansion } from './mission-expansion.mjs';
import { createDemandSources } from './demand-sources.mjs';
import { registryAndDnsEndpoints, verificationExpansionEndpoints } from './demand-verification.mjs';
import { chainStateEndpoints, chainStateSession, reserveAttestationEndpoint } from './intent-chain-state.mjs';
import { foreignExchangeEndpoints, marketEndpoints } from './intent-market.mjs';
import { recordEndpoints } from './intent-records.mjs';
import { auditEndpoints } from './intent-audit.mjs';
import { publicDataEndpoints } from './intent-public-data.mjs';
import { referenceEndpoints } from './intent-references.mjs';
import { portfolioEndpoints } from './intent-portfolio.mjs';
import { otherPublicEndpoints } from './intent-public-expansion.mjs';
import { signedRecordEndpoints } from './intent-signed-records.mjs';
import { textWorkflowEndpoints } from './intent-text-workflows.mjs';
import { publishedEvidenceEndpoints } from './intent-published-evidence.mjs';
import { mediaEvidenceEndpoints } from './intent-media-evidence.mjs';
import { tlsEvidenceEndpoints } from './intent-tls-evidence.mjs';

const newRoutes = [...chainStateEndpoints, ...marketEndpoints, ...recordEndpoints, ...registryAndDnsEndpoints,
  ...verificationExpansionEndpoints, ...auditEndpoints, ...publicDataEndpoints, ...referenceEndpoints, ...foreignExchangeEndpoints];
export const NEW_INTENT_ENDPOINTS = Object.freeze(newRoutes.map(({ handler, ...endpoint }) => endpoint));

const unavailableForSubmission = new Set([
  'SANCTIONS_SCREENING_MATCH_GENERAL', 'CHAT_COMPLETION_GENERAL', 'TEXT_GENERATION_GENERAL',
  // These sources failed the hosted acceptance checks on shared public egress.
  'FINANCIAL_DATA_GENERAL', 'TOKEN_HOLDER_COUNT_GENERAL', 'CODE_PATCH_VERIFY_GENERAL', 'REGRESSION_VERIFY_GENERAL'
]);
const latestPortfolioRoutes = [...otherPublicEndpoints, ...signedRecordEndpoints, ...textWorkflowEndpoints,
  ...publishedEvidenceEndpoints, reserveAttestationEndpoint, ...mediaEvidenceEndpoints, ...tlsEvidenceEndpoints];
export const latestPortfolioPaths = Object.freeze(latestPortfolioRoutes.map(({ path }) => path));
const portfolioRoutes = [...portfolioEndpoints, ...latestPortfolioRoutes];
const portfolioPaths = new Set(portfolioRoutes.map(endpoint => endpoint.path));
const recoveredPaths = new Set(['/v2/ethereum-token-holders', '/v2/public-ci-patch', '/v2/public-ci-regression']);

export function submissionExpansion({ portfolio = false, ...options } = {}) {
  const { endpoints, handlers } = createIntentExpansion({ retryPublicReads: true, ...options });
  const selected = endpoints.filter(({ intent, path }) => (portfolio && (portfolioPaths.has(path) || recoveredPaths.has(path))) ||
    (!portfolioPaths.has(path) && !unavailableForSubmission.has(intent)));
  return { endpoints: selected, handlers: Object.fromEntries(selected.map(endpoint => [endpoint.path, handlers[endpoint.path]])) };
}

export function createIntentExpansion({ fetchImpl = fetch, now = Date.now, retryPublicReads = false, finalizedAnchorTtlMs = 0, ethereumRpcProviders, gasNetworks } = {}) {
  const { read, answer } = createDemandSources(fetchImpl, now, { retryPublicReads });
  const mission = createMissionExpansion({ fetchImpl, now, gasNetworks });
  const demand = createDemandExpansion({ fetchImpl, now, retryPublicReads });
  const finalNhlRecords = new Map();
  // Only the resolved public header and its proofs cross requests. State reads stay request-bound.
  let anchor;
  const finalizedAnchor = finalizedAnchorTtlMs > 0 ? {
    get() {
      if (!anchor) return null;
      const current = now();
      if (current >= anchor.verifiedAt && current - anchor.verifiedAt < finalizedAnchorTtlMs &&
          Math.floor(current / 1000) - Number(anchor.block.timestamp) <= 1800) return anchor;
      return null;
    },
    set(candidate) {
      if (!this.get() || BigInt(candidate.block.height) > BigInt(anchor.block.height)) anchor = candidate;
    }
  } : undefined;
  const handlers = Object.fromEntries([...newRoutes, ...portfolioRoutes].map(({ path, handler }) => [path, (params, { signal, startSource, locationResolver }) => handler(params, {
    answer, now, finalizedAnchor, finalNhlRecords, signal, fetchImpl, beginSource: startSource, locationResolver,
    read: (url, options) => {
      startSource();
      return read(url, signal, options);
    },
    rpc: network => {
      startSource();
      const selected = ethereumRpcProviders && network.chainId === 1n ? { ...network, providers: ethereumRpcProviders } : network;
      return chainStateSession(selected, { fetchImpl, signal });
    }
  })]));
  return {
    endpoints: [...mission.endpoints, ...demand.endpoints, ...NEW_INTENT_ENDPOINTS,
      ...portfolioRoutes.map(({ handler, ...endpoint }) => endpoint)],
    handlers: { ...mission.handlers, ...demand.handlers, ...handlers }
  };
}
