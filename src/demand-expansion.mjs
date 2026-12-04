import { discoveryEndpoints } from './demand-discovery.mjs';
import { defiEndpoints } from './demand-defi.mjs';
import { createDemandSources } from './demand-sources.mjs';
import { verificationEndpoints } from './demand-verification.mjs';
import { evidenceEndpoints } from './top-demand-evidence.mjs';
import { generationEndpoints, runWorkersModel } from './top-demand-generation.mjs';
import { sanctionsEndpoint } from './top-demand-sanctions.mjs';

const definitions = [...discoveryEndpoints, ...verificationEndpoints, ...defiEndpoints,
  ...evidenceEndpoints, ...generationEndpoints, sanctionsEndpoint];
export const DEMAND_ENDPOINTS = Object.freeze(definitions.map(({ handler, ...endpoint }) => endpoint));

export function createDemandExpansion({ fetchImpl = fetch, now = Date.now, runModel, sanctionsSnapshot, retryPublicReads } = {}) {
  const sources = createDemandSources(fetchImpl, now, { retryPublicReads });
  const validatedCves = new Map();
  const handlers = Object.fromEntries(definitions.map(({ path, handler }) => [path, (params, { signal, startSource, ai, sanctionsStore }) => handler(params, {
    read: (url, options) => {
      startSource();
      return sources.read(url, signal, options);
    },
    answer: sources.answer,
    validatedCves,
    now,
    sanctionsSnapshot,
    sanctionsStore,
    runModel: (messages, options) => {
      startSource();
      return runModel ? runModel(messages, { ...options, signal }) : runWorkersModel(ai, messages, options);
    }
  })]));
  return { endpoints: DEMAND_ENDPOINTS, handlers };
}
