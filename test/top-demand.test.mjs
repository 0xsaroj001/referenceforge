import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemandExpansion } from '../src/demand-expansion.mjs';
import { createV2Handler } from '../src/v2.mjs';
import { parseOfacCsv, prepareSanctionsSnapshot } from '../src/top-demand-sanctions.mjs';

const now = () => Date.parse('2026-11-07T08:00:00Z');
const noFetch = () => assert.fail('Unexpected upstream request');

async function run(path, params, options = {}) {
  const handler = createV2Handler({ missionExpansion: createDemandExpansion({ now, fetchImpl: noFetch, ...options }) });
  const url = new URL('/v2/' + path, 'https://example.test');
  url.search = new URLSearchParams(params);
  const response = await handler(new Request(url));
  return { status: response.status, body: await response.json() };
}

test('OFAC CSV preserves a quoted comma, escaped quote and multiline remark', () => {
  assert.deepEqual(parseOfacCsv('1,"SURNAME, Name","quote ""literal""","two\r\nlines"\r\n2,plain,,end\r\n\x1a'), [
    ['1', 'SURNAME, Name', 'quote "literal"', 'two\r\nlines'], ['2', 'plain', '', 'end']
  ]);
  assert.throws(() => parseOfacCsv('1,"unterminated'), { code: 'INVALID_SOURCE_RESULT' });
});

function ofacFixture({ mismatched = false, badRedirect = false, ranged = false, badPart = false, flakyPart = false, readRanges = [] } = {}) {
  const authority = 'sanctionslistservice.ofac.treas.gov';
  const storage = 'wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com';
  const release = '11111111-1111-1111-1111-111111111111';
  const revision = '22222222-2222-2222-2222-222222222222';
  return async (input, options) => {
    const url = new URL(input), file = url.pathname.split('/').at(-1);
    if (url.hostname === authority) {
      const selected = mismatched && file === 'ALT.CSV' ? release : revision;
      return new Response(null, { status: 302, headers: {
        location: `https://${badRedirect ? 'invalid.example' : storage}/Published/${release}/2026-11-05/${selected}/${file}`
      } });
    }
    assert.equal(url.hostname, storage);
    const count = file.startsWith('CONS') ? 50 : 1000;
    const isAlias = file.endsWith('ALT.CSV');
    const csv = Array.from({ length: count }, (_, index) => {
      const id = index + 1;
      if (file === 'SDN.CSV' && index === 0) return '1,"LAZARUS GROUP","entity","DPRK3"';
      if (file === 'ALT.CSV' && index === 0) return '1,1,"aka","HIDDEN COBRA"';
      const remark = ranged && file === 'SDN.CSV' ? ',"' + 'x'.repeat(1200) + '"' : '';
      return isAlias ? `${id},${id},"aka","Test Alternate ${id}"` : `${id},"Test Organization ${id}","entity","TEST"${remark}`;
    }).join('\n');
    if (ranged && file === 'SDN.CSV') {
      const [, lower, upper] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.range);
      const start = Number(lower), end = Math.min(Number(upper), csv.length - 1);
      readRanges.push([start, end]);
      if (flakyPart && start > 0 && readRanges.length === 2) return new Response(null, { status: 503 });
      return new Response(csv.slice(start, end + 1), { status: 206, headers: {
        'content-range': `bytes ${start}-${end}/${csv.length}`, etag: start > 0 && badPart ? '"different"' : '"same"'
      } });
    }
    return new Response(csv);
  };
}

test('sanctions checks alias identity, refuses a near spelling and rejects inconsistent downloads', async () => {
  const sanctionsSnapshot = await prepareSanctionsSnapshot({ fetchImpl: ofacFixture(), now });
  const matched = await run('sanctions-screen', { name: 'Cobra Hidden' }, { sanctionsSnapshot });
  assert.equal(matched.status, 200);
  assert.equal(matched.body.matched, true);
  assert.match(matched.body.matches[0], /OFAC SDN #1/);
  assert.equal(matched.body.evidence.identity_review_required, true);
  const absent = await run('sanctions-screen', { name: 'Ordinary Fixture Business' }, { sanctionsSnapshot });
  assert.equal(absent.body.matched, false);
  assert.deepEqual(absent.body.lists, ['OFAC SDN', 'OFAC Consolidated Non-SDN']);
  for (const [fixture, code] of [
    [{ mismatched: true }, 'SANCTIONS_SNAPSHOT_CHANGED'],
    [{ badRedirect: true }, 'SOURCE_UNAVAILABLE']
  ]) {
    const failures = [];
    await assert.rejects(prepareSanctionsSnapshot({ fetchImpl: ofacFixture(fixture), now,
      onFailure: failure => failures.push(failure) }), { code });
    assert.deepEqual(failures.map(({ file }) => file).sort(),
      fixture.badRedirect ? ['ALT.CSV', 'SDN.CSV'] : []);
    for (const { stage, http_status, timed_out } of failures) {
      assert.deepEqual({ stage, http_status, timed_out }, { stage: 'source_redirect', http_status: 302, timed_out: false });
    }
  }
  for (const [name, options, code] of [
    ['Lazaruz Group', { sanctionsSnapshot }, 'SANCTIONS_NAME_REVIEW'],
    ['Lazarus Group', {}, 'SANCTIONS_SNAPSHOT_UNAVAILABLE'],
    ['Lazarus Group', { sanctionsSnapshot: { ...sanctionsSnapshot, sources: [] } }, 'SANCTIONS_SNAPSHOT_UNAVAILABLE'],
    ['Lazarus Group', { sanctionsSnapshot, now: () => sanctionsSnapshot.expiresAt }, 'SANCTIONS_SNAPSHOT_UNAVAILABLE']
  ]) {
    const result = await run('sanctions-screen', { name }, options);
    assert.equal(result.body.error.code, code);
    assert.equal(Object.hasOwn(result.body, 'matched'), false);
  }
});

test('the large SDN export uses bounded contiguous ranges and rejects a changed storage revision', async () => {
  const readRanges = [];
  const sanctionsSnapshot = await prepareSanctionsSnapshot({ fetchImpl: ofacFixture({ ranged: true, readRanges }), now });
  assert.equal(sanctionsSnapshot.publications[0].primary_rows, 1000);
  assert.equal(readRanges.length, 2);
  assert.equal(readRanges[1][0], readRanges[0][1] + 1);
  const result = await run('sanctions-screen', { name: 'Test Organization 999' }, { sanctionsSnapshot });
  assert.equal(result.body.matched, true);
  assert.match(result.body.matches[0], /#999/);
  const retried = [];
  await prepareSanctionsSnapshot({ fetchImpl: ofacFixture({ ranged: true, flakyPart: true, readRanges: retried }), now });
  assert.deepEqual(retried, [readRanges[0], readRanges[1], readRanges[1]]);
  await assert.rejects(prepareSanctionsSnapshot({ fetchImpl: ofacFixture({ ranged: true, badPart: true }), now }), { code: 'SOURCE_UNAVAILABLE' });
});

test('unsupported fact checks remain unverified without making a source request', async () => {
  const result = await run('fact-check', { claim: 'Mars will be colonized next year.' });
  assert.equal(result.status, 200);
  assert.equal(result.body.verdict, 'Unverified');
  assert.equal(result.body.evidence.verified_answer, false);
  assert.deepEqual(result.body.sources, []);
});

test('fact checks reuse a validated NVD record for one minute and reject expired evidence', async () => {
  let time = now(), requests = 0;
  const expansion = createDemandExpansion({ now: () => time, async fetchImpl() {
    if (++requests > 1) return new Response(null, { status: 503 });
    return Response.json({ format: 'NVD_CVE', vulnerabilities: [{ cve: {
      id: 'CVE-2024-3094', published: '2024-03-29T00:00:00Z', references: [],
      descriptions: [{ lang: 'en', value: 'Test description' }],
      metrics: { cvssMetricV31: [{ source: 'nvd@nist.gov', type: 'Primary',
        cvssData: { version: '3.1', baseScore: 10, baseSeverity: 'CRITICAL' } }] }
    } }] });
  } });
  const handler = createV2Handler({ missionExpansion: expansion });
  const check = score => handler(new Request('https://example.test/v2/fact-check?' +
    new URLSearchParams({ claim: `CVE-2024-3094 has a CVSS v3.1 score of ${score}` })));
  assert.equal((await (await check(10)).json()).verdict, 'True');
  assert.equal((await (await check(2)).json()).verdict, 'False');
  assert.equal(requests, 1);
  time += 60_000;
  assert.equal((await check(10)).status, 503);
  assert.equal(requests, 2);
});

test('generation preserves attribution and refuses missing, truncated and unlabeled prediction output', async () => {
  const response = { text: '{"reason":"The conditions are unsuitable.","verdict":"Unlikely"}', finish: 'stop', model: 'local-test' };
  const correct = await run('chat-completion', { message: 'Will it happen?' }, { runModel: async (_, options) => {
    assert.equal(options.responseFormat.type, 'json_schema');
    return response;
  } });
  assert.equal(correct.body.verdict, 'Unlikely');
  assert.equal(correct.body.evidence.model, 'local-test');
  assert.equal(correct.body.evidence.verified_answer, false);
  for (const [result, code] of [
    [await run('text-generation', { prompt: 'Write an invitation.' }), 'MODEL_UNAVAILABLE'],
    [await run('text-generation', { prompt: 'Write an invitation.' }, { runModel: async () => ({ ...response, finish: 'length' }) }), 'MODEL_OUTPUT_INCOMPLETE'],
    [await run('chat-completion', { message: 'Will it happen?' }, { runModel: async () => ({ ...response, text: 'Possibly.' }) }), 'MODEL_VERDICT_MISSING'],
    [await run('chat-completion', { message: 'Will it happen?' }, { runModel: async () => ({ ...response,
      text: '{"reason":"There is no relevant evidence.","verdict":"Uncertain","score":1}' }) }), 'MODEL_VERDICT_MISSING']
  ]) assert.equal(result.body.error.code, code);
});

test('explicit fact-check chat cites the underlying source and leaves unsupported claims unverified', async () => {
  const result = await run('chat-completion', { message: 'Fact check: CVE-2024-3094 has a CVSS v3.1 score of 10.' }, {
    runModel: () => assert.fail('A source-backed check must not call an inference model'),
    fetchImpl: async () => Response.json({ format: 'NVD_CVE', vulnerabilities: [{ cve: {
      id: 'CVE-2024-3094', published: '2024-03-29T00:00:00Z', references: [], descriptions: [{ lang: 'en', value: 'Example.' }],
      metrics: { cvssMetricV31: [{ source: 'nvd@nist.gov', type: 'Primary', cvssData: { version: '3.1', baseScore: 10, baseSeverity: 'CRITICAL' } }] }
    } }] })
  });
  assert.equal(result.status, 200);
  assert.match(result.body.reply, /^True\. .*https:\/\/nvd.nist.gov/s);
  assert.equal(result.body.evidence.mode, 'fact_check');
  assert.equal(result.body.evidence.verified_answer, true);
  assert.equal(Object.hasOwn(result.body, 'verdict'), false);

  const unknown = await run('chat-completion', { message: 'Fact check: Everyone likes red.' });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body.evidence.verified_answer, false);
  assert.match(unknown.body.reply, /^Unverified\./);
});
