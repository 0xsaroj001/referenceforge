import { demandRoute, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';

const hours = 3_600_000;

const equities = new Set(['AAPL', 'AMZN', 'GOOGL', 'META', 'MSFT', 'NVDA']);
async function equityQuote({ ticker }, { read, now, answer }) {
  const symbol = inputText(ticker, 'equity ticker').toUpperCase();
  if (!equities.has(symbol)) refuse('UNSUPPORTED_EQUITY', 'Supported equity tickers are AAPL, AMZN, GOOGL, META, MSFT and NVDA.');
  const url = queryUrl('https://query1.finance.yahoo.com/v8/finance/chart/' + symbol, { range: '5d', interval: '1d' });
  const { data, source } = await read(url, { limit: 8192 });
  const chart = data?.chart;
  sourceCheck(chart?.error === null && chart.result?.length === 1);
  const record = chart.result[0], quote = record.meta, price = quote?.regularMarketPrice, observed = quote?.regularMarketTime * 1000;
  const lastSession = record.timestamp?.at(-1) * 1000, close = record.indicators?.quote?.[0]?.close?.at(-1);
  sourceCheck(quote?.symbol === symbol && quote.exchangeName === 'NMS' && quote.currency === 'USD' && quote.instrumentType === 'EQUITY' &&
    Number.isInteger(observed) && observed <= now() + 60_000 && Number.isFinite(lastSession) && observed >= lastSession && observed - lastSession < 15 * hours &&
    Number.isFinite(price) && price >= 0.01 && price <= 1e6 && Number.isFinite(close) && Math.abs(close - price) <= Math.max(0.01, price * 0.002));
  if (now() - observed > 96 * hours) refuse('STALE_EQUITY_QUOTE', 'The published regular-session quote is over four days old.', 503);
  return answer({ price_usd: price }, { scope: 'Latest regular-session price published by Yahoo Finance, checked against its daily series. It can be delayed.' }, [source],
    { ticker: symbol, exchange: quote.fullExchangeName, observed_at: new Date(observed).toISOString(), daily_close_or_last_mark: close });
}

async function botDisclosure({ account }, { read, answer, now }) {
  const handle = inputText(account, 'Bluesky handle').toLowerCase().replace(/^@/, '');
  if (handle.length > 120 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(handle)) {
    refuse('UNSUPPORTED_BOT_ACCOUNT', 'Supply an exact Bluesky handle.');
  }
  const { data, source } = await read(queryUrl('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile', { actor: handle }), { limit: 32_768 });
  sourceCheck(data?.handle === handle && /^did:(?:plc|web):[^\s/]{3,180}$/.test(data.did) && Array.isArray(data.labels));
  const profile = `at://${data.did}/app.bsky.actor.profile/self`;
  const bot = data.labels.some(label => label.src === data.did && label.uri === profile && label.val === 'bot' && !label.neg &&
    (!label.exp || Date.parse(label.exp) > now()));
  return answer({ account: handle, verdict: bot ? 'bot' : 'inconclusive',
    signals: [bot ? 'The account owner attached the bot label to its own profile.' : 'No current owner-authored bot label was present.'] },
    { scope: 'Authenticated self-disclosure as propagated by the public Bluesky profile service.' }, [source], { did: data.did });
}

async function advisoryReview({ target }, { read, answer }) {
  const dependency = inputText(target, 'pinned package version');
  const npm = /^(?:npm:)?((?:@[a-z0-9][a-z0-9._-]{0,38}\/)?[a-z0-9][a-z0-9._-]{0,63})@((?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4}))$/.exec(dependency);
  if (!npm) refuse('UNSUPPORTED_SECURITY_SCOPE', 'Use a pinned npm dependency such as lodash@4.17.20.');
  const [, name, version] = npm;
  const registryUrl = `https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`;
  const registry = await read(registryUrl, { limit: 524_288, onFailure({ http_status, timed_out }) {
    if (http_status === 404 && !timed_out) {
      refuse('PACKAGE_VERSION_NOT_FOUND', `The public npm registry has no release for ${name} ${version}.`);
    }
  } });
  sourceCheck(registry.data?.name === name && registry.data.version === version);
  const { data, source } = await read('https://api.osv.dev/v1/query', { limit: 524_288,
    jsonBody: { version, package: { name, ecosystem: 'npm' } } });
  sourceCheck(data && typeof data === 'object' && !Array.isArray(data) && data.next_page_token === undefined &&
    (Object.keys(data).length === 0 || (Array.isArray(data.vulns) && data.vulns.length <= 80)));
  const report = new Map();
  for (const record of data.vulns ?? []) {
    sourceCheck(typeof record?.id === 'string' && /^[A-Z0-9][A-Za-z0-9-]{4,60}$/.test(record.id) &&
      Array.isArray(record.affected) && record.affected.some(item => item?.package?.ecosystem === 'npm' && item.package.name === name) &&
      (record.aliases === undefined || (Array.isArray(record.aliases) && record.aliases.every(alias => typeof alias === 'string'))));
    if (record.withdrawn) continue;
    const id = record.aliases?.find(alias => /^CVE-\d{4}-\d{4,12}$/.test(alias)) ?? record.id;
    if (!report.has(id)) report.set(id, `${id}: https://osv.dev/vulnerability/${record.id}`);
  }
  return answer({ verdict: report.size ? 'Needs changes' : 'Secure', vulnerability_count: report.size, issues: [...report.values()],
    summary: `${report.size} known published OSV advisories for ${name} ${version}.` },
  { scope: 'Published OSV advisories for one exact registry release. A zero count describes the current OSV query.' },
  [registry.source, source], { ecosystem: 'npm', package: name, version });
}

export const publishedEvidenceEndpoints = [
  demandRoute('STOCK_PRICE_US_EQUITY', 'published-us-equity-quote', [3, 1], 'Latest publisher regular-session USD quote for a supported Nasdaq equity.',
    [parameter('ticker', 'AAPL, AMZN, GOOGL, META, MSFT or NVDA.')], { price_usd: 'US dollars' }, equityQuote),
  demandRoute('SOCIAL_BOT_DETECTION_GENERAL', 'bluesky-bot-disclosure', [3, 3], 'Check whether an exact Bluesky account declares a bot profile label.',
    [parameter('account', 'Exact Bluesky handle.')], { account: null, verdict: null, signals: null }, botDisclosure, ['bot_score']),
  demandRoute('SECURITY_REVIEW_GENERAL', 'npm-version-advisory-review', [3, 3], 'Review published advisories for a pinned npm dependency.',
    [parameter('target', 'npm:package@major.minor.patch.')], { verdict: null, vulnerability_count: 'vulnerabilities', issues: null, summary: null }, advisoryReview)
];
