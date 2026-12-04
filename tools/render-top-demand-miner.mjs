import { placesDescriptor } from './render-places-miner.mjs';
import { MISSION_ENDPOINTS } from '../src/mission-expansion.mjs';
import { DEMAND_ENDPOINTS } from '../src/demand-expansion.mjs';

export const TOP_DEMAND_INTENTS = Object.freeze([
  'SANCTIONS_SCREENING_MATCH_GENERAL', 'CHAT_COMPLETION_GENERAL', 'WEB_SEARCH_GENERAL', 'RESEARCH_QUERY_GENERAL',
  'CORPORATE_REGISTRY_LOOKUP_GENERAL', 'NEWS_SEARCH_GENERAL', 'FACT_CHECK_GENERAL', 'TEXT_GENERATION_GENERAL',
  'ACADEMIC_SEARCH_GENERAL', 'GAS_PRICE_GENERAL'
]);

export function topDemandDescriptor(options) {
  const descriptor = placesDescriptor(options);
  descriptor.description += ' Includes scoped OFAC name screening, source-backed search and research, exact fact checks, model inference and corroborated execution gas quotes.';
  const endpoints = [...MISSION_ENDPOINTS, ...DEMAND_ENDPOINTS].filter(endpoint => TOP_DEMAND_INTENTS.includes(endpoint.intent));
  for (const endpoint of endpoints) {
    const { path, intent } = endpoint;
    descriptor.semantics.supported_intents.push(intent);
    descriptor.endpoints.push({
      path, external_path: path, method: 'GET', description: endpoint.description, intents: [intent],
      params: { query: { required: endpoint.params.map(param => ({ ...param, intents: ['*'] })), optional: [] } }
    });
    descriptor.intent_mapping[intent] = {
      endpoint: path,
      input: Object.fromEntries(endpoint.params.map(({ name }) => [name, { from: name }])),
      output: Object.fromEntries(Object.entries(endpoint.output).map(([name, unit]) => [name, { path: name, ...(unit ? { unit } : {}) }]))
    };
  }
  return descriptor;
}
