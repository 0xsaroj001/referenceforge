import assert from 'node:assert/strict';
import test from 'node:test';
import { createV2Handler } from '../src/v2.mjs';
import { createDemandExpansion } from '../src/demand-expansion.mjs';
import { createIntentExpansion } from '../src/intent-expansion.mjs';

const now = Date.parse('2026-11-06T09:00:00Z');

async function run(path, params, upstream) {
  const handler = createV2Handler({ missionExpansion: createDemandExpansion({
    now: () => now,
    fetchImpl: async (url, options) => {
      assert.equal(options.redirect, 'manual');
      const result = upstream(new URL(url));
      return result instanceof Response ? result : Response.json(result);
    }
  }) });
  const url = new URL('/v2/' + path, 'https://test.example');
  url.search = new URLSearchParams(params);
  const response = await handler(new Request(url));
  return { status: response.status, body: await response.json() };
}

test('research route retries one temporary source failure and preserves evidence validation', async () => {
  const attempts = [
    new Response(null, { status: 503 }),
    Response.json({ resultList: { result: [{
      source: 'MED', isOpenAccess: 'Y', id: '12345', title: 'Exercise study',
      abstractText: 'The study reported improved mobility following the exercise program.'
    }] } })
  ];
  const handler = createV2Handler({ missionExpansion: createDemandExpansion({
    now: () => now,
    fetchImpl: async url => {
      if (new URL(url).hostname === 'eutils.ncbi.nlm.nih.gov') return new Response(null, { status: 503 });
      const response = attempts.shift();
      assert(response, 'More than one retry');
      return response;
    }
  }) });
  const request = () => new Request('https://test.example/v2/research-query?question=knee+exercise');
  const recovery = await handler(request());
  const body = await recovery.json();
  assert.equal(recovery.status, 200);
  assert.deepEqual(body.sources, ['https://europepmc.org/article/MED/12345']);
  assert.match(body.evidence.sources[0].payload_sha256, /^[0-9a-f]{64}$/);
  assert.equal(body.evidence.sources[0].retried, true);
  assert.equal(attempts.length, 0);

  attempts.push(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }));
  const limited = await handler(request());
  assert.equal(limited.status, 503);
  assert.equal((await limited.json()).error.code, 'SOURCE_UNAVAILABLE');

  attempts.push(new Response(null, { status: 503 }), new Response(null, { status: 503 }), Response.json({}));
  const unavailable = await handler(request());
  assert.equal(unavailable.status, 503);
  assert.equal(attempts.length, 1, 'A second transient response must be returned to the caller');
  attempts.length = 0;

  attempts.push(new Response('bad payload'), Response.json({}));
  const invalid = await handler(request());
  assert.equal(invalid.status, 502);
  assert.equal((await invalid.json()).error.code, 'INVALID_SOURCE_RESULT');
  assert.equal(attempts.length, 1, 'Malformed evidence must be refused on the first attempt');
});

test('research route recovers from a Europe PMC outage with verified PubMed records', async () => {
  let mismatch = false;
  const handler = createV2Handler({ missionExpansion: createDemandExpansion({
    now: () => now,
    fetchImpl: async url => {
      const upstream = new URL(url);
      if (upstream.hostname === 'www.ebi.ac.uk') return new Response(null, { status: 503, headers: { 'retry-after': '60' } });
      assert.equal(upstream.hostname, 'eutils.ncbi.nlm.nih.gov');
      if (upstream.pathname.endsWith('esearch.fcgi')) {
        assert.match(upstream.searchParams.get('term'), /"knee rehabilitation"\[Title\/Abstract\].*pubmed pmc open access\[filter\]/);
        return Response.json({ esearchresult: { count: '2', idlist: ['123', '124'] } });
      }
      assert.equal(upstream.pathname, '/entrez/eutils/efetch.fcgi');
      assert.equal(upstream.searchParams.get('id'), '123,124');
      assert.equal(upstream.searchParams.get('rettype'), 'medline');
      return new Response(`PMID- ${mismatch ? '199' : '123'}\nDP  - 2024 Mar\nTI  - Exercise trial\nAB  - CONCLUSIONS: Exercise improved\n      mobility throughout the twelve week study.\nPT  - Randomized Controlled Trial\nPMC - PMC123\n\nPMID- 124\nTI  - Withdrawn trial\nAB  - The trial found no benefit from the treatment.\nPMC - PMC124\nRIN - Retracted by PMID 125\n`);
    }
  }) });
  const request = () => new Request('https://test.example/v2/research-query?question=knee+rehabilitation');
  const recovery = await handler(request());
  const body = await recovery.json();
  assert.equal(recovery.status, 200);
  assert.deepEqual(body.sources, ['https://pubmed.ncbi.nlm.nih.gov/123/']);
  assert.match(body.answer, /Exercise improved mobility/);
  assert.equal(body.evidence.publisher, 'PubMed');
  assert.equal(body.evidence.sources.length, 2);
  assert(body.evidence.sources.every(source => /^[0-9a-f]{64}$/.test(source.payload_sha256)));
  mismatch = true;
  const refusal = await handler(request());
  assert.equal(refusal.status, 502);
  assert.equal((await refusal.json()).error.code, 'INVALID_SOURCE_RESULT');
});

test('research snippets keep the paper, publication type and excerpt section aligned', async () => {
  const fakePaper = (id, title, abstractText, pubType) => ({ id, title, abstractText, source: 'MED', isOpenAccess: 'Y', pubYear: '2024', pubTypeList: { pubType: [pubType] } });
  const result = await run('research-query', { question: 'knee rehabilitation' }, () => ({ resultList: { result: [
    fakePaper('123', 'Duplicate original research', '<h4>Conclusions</h4>The evidence showed no detectable change in measured mobility.<h4>Trial registration</h4>Read the unrelated trial identifier here for more information.', 'Randomized Controlled Trial'),
    fakePaper('123', 'Duplicate record', 'Patients experienced improvement according to the unclassified earlier draft.', 'Review'),
    fakePaper('124', 'Retracted study', 'This article is withdrawn due to a publication concern.', 'Retracted Publication'),
    fakePaper('125', 'Unstructured clinical report', 'Pain reduced and mobility improved after a twelve week program.', 'Clinical Trial')
  ] } }));
  assert.equal(result.status, 200);
  assert.equal(result.body.source_count, 2);
  assert.deepEqual(result.body.evidence.studies.map(row => [row.publication_type, row.section]),
    [['Randomized Controlled Trial', 'conclusion'], ['Clinical Trial', 'abstract_closing']]);
  assert.match(result.body.answer, /no detectable change/);
  assert.doesNotMatch(result.body.answer, /earlier draft|trial identifier|withdrawn/);
});

test('web search uses source excerpts and preserves link order through duplicates', async () => {
  const result = await run('web-search', { query: 'Marie Curie' }, url => {
    assert.equal(url.searchParams.get('q'), 'Marie Curie');
    return { pages: [
      { key: 'Marie_Curie', title: 'Marie Curie', description: 'Physicist &amp; chemist' },
      { key: 'Marie_Curie', title: 'Duplicate' },
      { key: 'Pierre_Curie', title: 'Pierre Curie', excerpt: '<span class="searchmatch">French</span> physicist' }
    ] };
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.brief, 'Top Wikipedia match: Marie Curie.');
  assert.match(result.body.answer, /Physicist & chemist/);
  assert.match(result.body.answer, /French physicist/);
  assert.doesNotMatch(result.body.answer, /span|Duplicate/);
  assert.deepEqual(result.body.sources, ['https://en.wikipedia.org/wiki/Marie_Curie', 'https://en.wikipedia.org/wiki/Pierre_Curie']);
});

test('DNS follows a validated alias and fails closed when resolvers disagree', async () => {
  const params = { name: 'alias.example.com', record_type: 'A' };
  const resolved = {
    Status: 0, TC: false, Question: [{ name: 'alias.example.com.', type: 1 }],
    Answer: [{ name: 'alias.example.com.', type: 5, data: 'target.example.com.' },
      { name: 'target.example.com.', type: 1, data: '192.0.2.1' }]
  };
  const answer = await run('dns-record', params, () => resolved);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.has_record, true);
  const disagree = await run('dns-record', params, url => url.hostname === 'dns.google' ? resolved : { ...resolved, Answer: [] });
  assert.equal(disagree.status, 503);
  assert.equal(disagree.body.error.code, 'DNS_RESOLVER_DISAGREEMENT');
  assert.equal(Object.hasOwn(disagree.body, 'has_record'), false);
});

test('SEC filing counts include only exact matches from the current index and its named archives', async () => {
  const params = { entity: 'CIK 320193 10-K', period: '2025-01-01/2025-12-31' };
  const recent = {
    filingDate: ['2025-10-31', '2025-08-01', '2024-11-01'], form: ['10-K', '10-Q', '10-K'],
    accessionNumber: ['0000320193-25-000079', '0000320193-25-000055', '0000320193-24-000123'],
    primaryDocument: ['aapl-20250927.htm', 'aapl-20250628.htm', 'aapl-20240928.htm']
  };
  const source = { cik: '0000320193', name: 'Apple Inc.', filings: { recent, files: [] } };
  const result = await run('regulatory-filings', params, () => source);
  assert.equal(result.status, 200);
  assert.equal(result.body.filing_count, 1);
  assert.equal(result.body.urls[0], 'https://www.sec.gov/Archives/edgar/data/320193/000032019325000079/aapl-20250927.htm');
  const name = 'CIK0000320193-submissions-001.json';
  const archived = {
    filingDate: ['2025-10-31', '2025-01-08'], form: ['10-K', '10-K'],
    accessionNumber: ['0000320193-25-000079', '0001193125-25-000001'], primaryDocument: ['aapl-20250927.htm', 'd10k.htm']
  };
  source.filings.files = [
    { name, filingFrom: '2025-01-01', filingTo: '2025-11-03', filingCount: 2 },
    { name: 'CIK0000320193-submissions-002.json', filingFrom: '1994-01-26', filingTo: '2001-01-04', filingCount: 300 }
  ];
  const upstream = url => {
    if (url.pathname.endsWith('CIK0000320193.json')) return source;
    assert.equal(url.href, `https://data.sec.gov/submissions/${name}`);
    return archived;
  };
  const covered = await run('regulatory-filings', params, upstream);
  assert.equal(covered.status, 200);
  assert.equal(covered.body.filing_count, 2);
  assert.deepEqual(covered.body.evidence.sources.map(s => s.source_url.split('/').at(-1)), ['CIK0000320193.json', name]);

  const older = await run('fact-check', { claim: 'SEC CIK 320193 filed Form 10-K between 2025-01-01 and 2025-01-15' }, upstream);
  assert.equal(older.status, 200);
  assert.equal(older.body.verdict, 'True');
  assert(older.body.sources.some(url => url.endsWith(name)));

  const unavailable = await run('fact-check', { claim: 'SEC CIK 320193 filed Form 10-K between 2025-01-01 and 2025-01-15' },
    url => url.pathname.endsWith(name) ? new Response(null, { status: 503 }) : source);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error.code, 'SOURCE_UNAVAILABLE');
  assert.equal(Object.hasOwn(unavailable.body, 'verdict'), false);

  source.filings.files[0].filingCount = 3;
  const truncated = await run('regulatory-filings', params, upstream);
  assert.equal(truncated.status, 502);
  assert.equal(truncated.body.error.code, 'INVALID_SOURCE_RESULT');
  source.filings.files[0].filingCount = 2;

  archived.form[0] = '8-K';
  const conflict = await run('regulatory-filings', params, upstream);
  assert.equal(conflict.status, 503);
  assert.equal(conflict.body.error.code, 'FILING_SOURCE_DISAGREEMENT');

  source.filings.files[0].name = 'CIK0000320194-submissions-001.json';
  const wrongIssuer = await run('regulatory-filings', params, () => source);
  assert.equal(wrongIssuer.status, 502);
  assert.equal(wrongIssuer.body.error.code, 'INVALID_SOURCE_RESULT');
});

test('NHL score and winner condition share only fresh, source-approved final results', async () => {
  let time = now, calls = 0, cacheControl = 'max-age=120, s-maxage=12', gameState = 'OFF';
  const handler = createV2Handler({ missionExpansion: createIntentExpansion({
    now: () => time, fetchImpl: async url => {
      calls++;
      assert.equal(url, 'https://api-web.nhle.com/v1/gamecenter/2023030417/landing');
      return Response.json({ id: 2023030417, gameDate: '2024-06-24', gameState,
        homeTeam: { abbrev: 'FLA', score: 2 }, awayTeam: { abbrev: 'EDM', score: 1 } },
      { headers: { 'cache-control': cacheControl, age: '5' } });
    }
  }) });
  const request = (path, query) => handler(new Request('https://test.example/v2/' + path + '?' + new URLSearchParams(query)));
  const game = () => request('nhl-game-result', { game: 'NHL 2023030417' });
  const outcome = team => request('nhl-winner-condition', { event: 'NHL 2023030417 winner ' + team });
  const score = await (await game()).json();
  time += 6999;
  const winner = await (await outcome('FLA')).json();
  assert.equal(winner.resolved_yes, true);
  assert.equal(winner.evidence.sources[0].cache_hit, true);
  assert.equal(winner.evidence.sources[0].payload_sha256, score.evidence.sources[0].payload_sha256);
  assert.equal(winner.evidence.sources[0].fetched_at, score.evidence.sources[0].fetched_at);
  assert.equal((await (await outcome('BOS')).json()).error.code, 'TEAM_NOT_IN_GAME');
  assert.equal(calls, 1);

  time++;
  gameState = 'LIVE';
  assert.equal((await (await game()).json()).error.code, 'GAME_NOT_FINAL');
  assert.equal((await (await game()).json()).error.code, 'GAME_NOT_FINAL');
  assert.equal(calls, 3);

  gameState = 'FINAL';
  cacheControl = 'private, max-age=600';
  assert.equal((await game()).status, 200);
  assert.equal((await outcome('EDM')).status, 200);
  assert.equal(calls, 5);
});

test('NHL matchups resolve only a unique date and team pairing with a verified final', async () => {
  const date = '2024-06-24', id = 2023030417;
  const calls = [];
  const team = (abbrev, place, name) => ({ abbrev, placeName: { default: place }, commonName: { default: name } });
  const scheduled = { id, homeTeam: team('FLA', 'Florida', 'Panthers'), awayTeam: team('EDM', 'Edmonton', 'Oilers') };
  const day = { date, numberOfGames: 1, games: [scheduled] };
  const final = { id, gameDate: date, gameState: 'OFF',
    homeTeam: { abbrev: 'FLA', score: 2 }, awayTeam: { abbrev: 'EDM', score: 1 } };
  const handler = createV2Handler({ missionExpansion: createIntentExpansion({
    now: () => now,
    async fetchImpl(url) {
      calls.push(new URL(url).pathname);
      if (url.endsWith('/schedule/' + date)) return Response.json({ gameWeek: [day] });
      assert(url.endsWith('/gamecenter/' + id + '/landing'));
      return Response.json(final);
    }
  }) });
  const request = async game => {
    const response = await handler(new Request('https://test.example/v2/nhl-game-result?' + new URLSearchParams({ game })));
    return [response.status, await response.json()];
  };
  const assertError = async (game, status, code) => {
    const [actualStatus, body] = await request(game);
    assert.equal(actualStatus, status);
    assert.equal(body.error.code, code);
  };
  const named = 'NHL Edmonton Oilers vs Florida Panthers on ' + date;
  const [status, body] = await request(named);
  assert.equal(status, 200);
  assert.deepEqual([body.winner, body.home_team, body.away_team, body.home_score, body.away_score, body.date],
    ['Florida Panthers', 'Florida Panthers', 'Edmonton Oilers', 2, 1, date]);
  assert.equal(body.evidence.game_id, String(id));
  assert.deepEqual(body.evidence.sources.map(({ source_url }) => new URL(source_url).pathname), calls);
  assert.deepEqual(calls, ['/v1/schedule/' + date, '/v1/gamecenter/' + id + '/landing']);
  assert.equal((await request(date + ' EDM @ FLA'))[0], 200);
  assert.equal((await request(date + ' Panthers versus Oilers'))[0], 200);
  calls.length = 0;
  await assertError('EDM vs FLA 2024-02-30', 422, 'UNSUPPORTED_GAME_ID');
  await assertError('FLA vs FLA ' + date, 422, 'INVALID_NHL_MATCHUP');
  assert.deepEqual(calls, []);
  await assertError('FLA at EDM ' + date, 422, 'NHL_MATCHUP_NOT_FOUND');
  day.games.push({ ...scheduled, id: 2023030418 });
  day.numberOfGames++;
  await assertError(named, 422, 'AMBIGUOUS_NHL_MATCHUP');
  day.numberOfGames--;
  await assertError(named, 502, 'INVALID_SOURCE_RESULT');
  day.games.pop();
  final.gameState = 'LIVE';
  await assertError(named, 422, 'GAME_NOT_FINAL');
  final.gameState = 'OFF';
  final.gameDate = '2024-06-25';
  await assertError(named, 502, 'INVALID_SOURCE_RESULT');
});

test('published FIFA records distinguish a penalty winner, runner-up and a different finalist', async () => {
  const handler = createV2Handler({ missionExpansion: createIntentExpansion({ fetchImpl: () => assert.fail('Historical FIFA results should use the pinned archive') }) });
  const resolve = event => handler(new Request('https://test.example/v2/nhl-winner-condition?' + new URLSearchParams({ event })));
  const argentina = await (await resolve('Argentina won the 2022 FIFA World Cup final')).json();
  const france = await (await resolve('Did France win the 2022 FIFA World Cup final?')).json();
  const spain = await (await resolve('Did Spain win the 2010 FIFA World Cup final?')).json();
  assert.equal(argentina.resolved_yes, true);
  assert.deepEqual(argentina.evidence.match_score, [3, 3]);
  assert.deepEqual(argentina.evidence.shootout_score, [4, 2]);
  assert.equal(france.resolved_yes, false);
  assert.equal(france.winner, 'Argentina');
  assert.equal(argentina.evidence.historical_record_sha256, france.evidence.historical_record_sha256);
  assert.equal(spain.winner, 'Spain');
  assert.equal(spain.resolved_at, '2010-07-11');
  assert.equal((await (await resolve('Did Spain win the 2022 FIFA World Cup final?')).json()).error.code, 'TEAM_NOT_IN_GAME');
});

test('LEI lookup proves entity status separately from LEI renewal and can fact-check the recorded status', async () => {
  const lei = 'HWUPKR0MPOU8FGXBT394';
  const record = { data: { id: lei, type: 'lei-records', attributes: { lei,
    entity: { legalName: { name: 'Apple Inc.' }, jurisdiction: 'US-CA', status: 'ACTIVE', creationDate: '1977-01-03T00:00:00Z',
      legalAddress: { addressLines: ['Example address'], country: 'US', city: 'Cupertino', postalCode: '95014' } },
    registration: { status: 'LAPSED' }
  } } };
  const upstream = url => { assert.equal(url.href, `https://api.gleif.org/api/v1/lei-records/${lei}`); return record; };
  const company = `Apple Inc. (LEI ${lei})`;
  const verified = await run('corporate-registry', { company, jurisdiction: 'United States' }, upstream);
  assert.equal(verified.status, 200);
  assert.equal(verified.body.active, true);
  assert.equal(verified.body.jurisdiction, 'US-CA');
  assert.equal(verified.body.evidence.lei_registration_status, 'LAPSED');
  const wrongCountry = await run('corporate-registry', { company, jurisdiction: 'UK' }, upstream);
  assert.equal(wrongCountry.body.error.code, 'REGISTRY_JURISDICTION_MISMATCH');
  const wrongName = await run('corporate-registry', { company: `Different Ltd (LEI ${lei})`, jurisdiction: 'US' }, upstream);
  assert.equal(wrongName.body.error.code, 'REGISTRY_NAME_MISMATCH');
  const checked = await run('fact-check', { claim: `${company} is inactive in US-CA.` }, upstream);
  assert.equal(checked.body.verdict, 'False');
  assert.deepEqual(checked.body.sources, [`https://api.gleif.org/api/v1/lei-records/${lei}`]);
});

test('the yield route uses the pinned pool, strips incentives and rejects stale data', async () => {
  const params = { project: 'aave-v3', symbol: 'USDC', chain: 'Ethereum' };
  const source = { status: 'success', data: [{ timestamp: '2026-11-05T21:01:12.368Z', apyBase: 4.79787, apy: 6.5 }] };
  const result = await run('supply-yield', params, url => {
    assert.equal(url.pathname, '/chart/aa70268e-4b52-42bf-a116-608b370f9501');
    return source;
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.supply_apy, 479.787);
  source.data[0].timestamp = '2026-11-01T21:01:12.368Z';
  const stale = await run('supply-yield', params, () => source);
  assert.equal(stale.status, 503);
  assert.equal(stale.body.error.code, 'STALE_YIELD_SNAPSHOT');
  const wrong = await run('supply-yield', { ...params, chain: 'Optimism' }, () => assert.fail('Unsupported pool called a source'));
  assert.equal(wrong.status, 422);
});

test('Aave V3 maps the Base and native Arbitrum USDC reserves independently', async () => {
  const source = { status: 'success', data: [{ timestamp: '2026-11-05T21:01:12.368Z', apyBase: 3.125, apy: 9.5 }] };
  for (const [chain, pool, token] of [
    ['Base', '7e0661bf-8cf3-45e6-9424-31916d4c7b84', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'],
    ['eip155:42161', 'd9fa8e14-0447-4207-9ae8-7810199dfa1f', '0xaf88d065e77c8cc2239327c5edb3a432268e5831']
  ]) {
    const result = await run('supply-yield', { project: 'Aave V3', symbol: 'USDC', chain }, url => {
      assert.equal(url.pathname, '/chart/' + pool);
      return source;
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.supply_apy, 312.5);
    assert.equal(result.body.evidence.underlying_token, token);
  }
  const ambiguous = await run('supply-yield', { project: 'Aave V3', symbol: 'USDC.e', chain: 'Arbitrum One' },
    () => assert.fail('The bridged asset must not resolve to native USDC'));
  assert.equal(ambiguous.body.error.code, 'UNSUPPORTED_POOL');
});

test('Crossref keeps relevance order and DOI alignment when a record is repeated', async () => {
  const items = ['A', 'B', 'a', 'C'].map(letter => ({ DOI: '10.1234/' + letter, title: [letter] }));
  const result = await run('academic-search', { query: 'proof systems' }, () => ({
    status: 'ok', message: { 'total-results': 42, items }
  }));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.paper_titles, ['A', 'B', 'C']);
  assert.deepEqual(result.body.dois, ['10.1234/A', '10.1234/B', '10.1234/C']);
});

test('an exact DOI must resolve to the requested Crossref record', async () => {
  const params = { query: 'https://doi.org/10.1038/nature14539' };
  const work = { status: 'ok', 'message-type': 'work', message: { DOI: '10.1038/nature14539', title: ['Deep learning'] } };
  const result = await run('academic-search', params, url => {
    assert.equal(decodeURIComponent(url.pathname), '/works/10.1038/nature14539');
    assert.equal(url.search, '');
    return work;
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.paper_titles, ['Deep learning']);
  assert.equal(result.body.total_matches, 1);
  const mismatch = await run('academic-search', params, () => ({
    ...work, message: { ...work.message, DOI: '10.1038/s41586-021-03819-2' }
  }));
  assert.equal(mismatch.status, 502);
  assert.equal(mismatch.body.error.code, 'INVALID_SOURCE_RESULT');
});

test('a title, author and year lookup excludes near matches, other authors and later reprints', async () => {
  const work = {
    DOI: '10.1234/original', type: 'journal-article', title: ['A paper on concurrency'],
    author: [{ given: 'Edgar F.', family: 'Codd' }], published: { 'date-parts': [[1970, 6]] }
  };
  const result = await run('academic-search', { query: 'Find the paper “A paper on concurrency” by E. F. Codd (1970)' }, url => {
    assert.equal(url.searchParams.get('query.title'), work.title[0]);
    assert.equal(url.searchParams.get('query.author'), 'E. F. Codd');
    assert.match(url.searchParams.get('filter'), /from-pub-date:1970-01-01,until-pub-date:1970-12-31/);
    return { status: 'ok', message: { 'total-results': 68, items: [
      { ...work, DOI: '10.1234/reprint', published: { 'date-parts': [[1983]] } },
      { ...work, DOI: '10.1234/titlesake', author: [{ given: 'Alice', family: 'Codd' }] },
      { ...work, DOI: '10.1234/near-match', title: ['Notes on a paper on concurrency'] },
      work
    ] } };
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.dois, [work.DOI]);
  assert.equal(result.body.total_matches, 1);
  assert.equal(result.body.evidence.total_matches_scope, 'verified_candidates');
  assert.match(result.body.answer, /Edgar F\. Codd, 1970/);
});

test('a scoped IPv6 address cannot escape the public PTR lookup format', async () => {
  const result = await run('dns-record', { name: 'fe80::1%eth0', record_type: 'PTR' },
    () => assert.fail('scoped address reached a DNS resolver'));
  assert.equal(result.status, 422);
  assert.equal(result.body.error.code, 'INVALID_DNS_QUERY');
});
