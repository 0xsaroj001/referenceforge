import { placesDescriptor } from './render-places-miner.mjs';
import { submissionExpansion } from '../src/intent-expansion.mjs';

export const EXPANSION_ORIGIN = 'https://referenceforge-submission.sarojyadav123001.workers.dev';
export const EXPANSION_YAML_PATH = '/referenceforge-provider.yaml';
export const LEGACY_PORTFOLIO_YAML_PATH = '/referenceforge-portfolio.yaml';
export const PORTFOLIO_YAML_PATH = '/referenceforge-portfolio-v2.yaml';
export const COMPACT_PORTFOLIO_YAML_PATH = '/referenceforge-portfolio-compact.yaml';

const expandedDescriptions = {
  CORPORATE_REGISTRY_LOOKUP_GENERAL: 'Read an exact Norwegian organization name or number from Brønnøysund, or an exact name and LEI from GLEIF.',
  EVENT_OUTCOME_RESOLUTION_GENERAL: 'Resolve a winner condition for a finalized NHL game or a men’s FIFA World Cup final from 2002 through 2022.',
  FACT_CHECK_GENERAL: 'Verify exact NVD scores, dated SEC filings, or an active or inactive business status by exact name and LEI.',
  RESEARCH_QUERY_GENERAL: 'Return attributed excerpts from open-access biomedical abstracts with study links and available publication metadata.',
  WEB_SEARCH_GENERAL: 'Find relevant Wikipedia articles with links and plain-text context from the matched results.'
};

export function expansionDescriptor(baseUrl = EXPANSION_ORIGIN, { portfolio = false, legacyPortfolio = false } = {}) {
  const descriptor = placesDescriptor({ baseUrl });
  descriptor.description += ' Source-backed checks and deterministic workflows with the input subsets described on individual endpoints.';
  if (portfolio && !legacyPortfolio) descriptor.description += ' This release verifies alternate public sources for market data, holder counts, workflow runs, and study coverage.';
  const forecast = descriptor.endpoints.find(endpoint => endpoint.path === '/v2/weather/forecast');
  const forecastQuery = forecast.params.query;
  const window = forecastQuery.required.find(param => param.name === 'window_hours');
  forecastQuery.required = forecastQuery.required.filter(param => param.name !== 'window_hours');
  forecastQuery.optional.push({ ...window, description: 'Forecast window in hours (1 to 48), defaults to 24 when omitted.' });
  if (portfolio) {
    const query = descriptor.endpoints.find(endpoint => endpoint.path === '/v2/macro').params.query;
    const year = query.required.find(param => param.name === 'year');
    query.required = query.required.filter(param => param.name !== 'year');
    query.optional.push({ ...year, description: 'Year. Omit for the latest World Bank annual observation.' });
  }
  for (const endpoint of submissionExpansion({ portfolio }).endpoints) {
    const { path, intent } = endpoint;
    const params = { required: [], optional: [] };
    for (const { optional, name, type, description } of endpoint.params) {
      params[optional ? 'optional' : 'required'].push({ name, type, description, intents: ['*'] });
    }
    descriptor.semantics.supported_intents.push(intent);
    descriptor.endpoints.push({
      path, external_path: path, method: 'GET',
      description: (portfolio ? expandedDescriptions[intent] : undefined) ?? endpoint.description,
      intents: [intent], params: { query: params }
    });
    descriptor.intent_mapping[intent] = {
      endpoint: path,
      input: Object.fromEntries(endpoint.params.map(({ name }) => [name, { from: name }])),
      output: Object.fromEntries(Object.entries(endpoint.output).map(([name, unit]) => [name, { path: name, ...(unit ? { unit } : {}) }]))
    };
  }
  return descriptor;
}

export function expansionYaml(options) {
  return JSON.stringify(expansionDescriptor(EXPANSION_ORIGIN, options), null, options?.compact ? undefined : 2) + '\n';
}
