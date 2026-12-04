import {EVIDENCE_INTENTS, evaluateEvidence} from '../evaluator-v2/evidence-checkers.mjs';
import {parseUniqueJson} from '../evaluator-v2/strict-json.mjs';
import {UNEMPLOYMENT_INTENT} from '../evaluator-v2/unemployment-evidence.mjs';
import {boundedText} from '../src/onchain/rpc.mjs';
import release from '../dist/evaluator-review-data.json';

const maxBody = 64 * 1024;
const identity = 'referenceforge-h2-evidence-review';
const archive = '/ReferenceForge-H2-Ten-Evaluators.zip';
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
};
const casesByIntent = Object.groupBy(release.examples.cases, row => row.intent);
const paths = EVIDENCE_INTENTS.map(intent => {
  const runnable = '/run/' + intent;
  const examples = casesByIntent[intent].map(row => ({
    id: row.id, expected: row.expected,
    input: '/examples/' + intent + '/' + row.id,
    run: runnable + '?case=' + row.id,
  }));
  return {intent, runnable, examples};
});

const json = (body, status = 200, extra = {}) => Response.json(body, {status, headers: {...headers, ...extra}});
const fail = (error, status) => json({error}, status);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const code = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,70}$/.test(value) ? value : 'EVIDENCE_CHECK_FAILED';

function run(intent, input) {
  const result = evaluateEvidence(intent, input);
  return {
    intent, outcome: result.outcome, source_authenticity_verified: false,
    ...(result.refusal ? {refusal: code(result.refusal)} : {}),
    ...(result.reason ? {reason: code(result.reason)} : {}),
    ...(result.reasons?.length ? {reasons: result.reasons.map(code)} : {}),
  };
}

function exampleInput(row) {
  const {request, candidate} = row;
  const evidence = row.evidence ?? (row.intent === UNEMPLOYMENT_INTENT && release.examples.unemployment_snapshot);
  return {request, evidence, candidate};
}

async function runSubmitted(request, intent) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return fail('JSON_CONTENT_TYPE_REQUIRED', 415);
  }
  if (Number(request.headers.get('content-length')) > maxBody) return fail('REQUEST_TOO_LARGE', 413);
  let text;
  const timeout = AbortSignal.timeout(3000);
  try {
    text = await boundedText(request, maxBody, AbortSignal.any([request.signal, timeout]));
  } catch (error) {
    if (error.message === 'response too large') return fail('REQUEST_TOO_LARGE', 413);
    return timeout.aborted ? fail('REQUEST_TIMEOUT', 408) : fail('INVALID_REQUEST_BODY', 400);
  }
  let input;
  try { input = parseUniqueJson(text); }
  catch { return fail('INVALID_OR_DUPLICATE_JSON', 400); }
  if (!plain(input) || Object.keys(input).length !== 3 || !Object.hasOwn(input, 'request') ||
      !Object.hasOwn(input, 'candidate') || !Object.hasOwn(input, 'evidence') ||
      !plain(input.request) || !(plain(input.evidence) || Array.isArray(input.evidence)) ||
      typeof input.candidate !== 'string') {
    return fail('EXPECTED_REQUEST_EVIDENCE_AND_RAW_CANDIDATE_JSON', 400);
  }
  return json(run(intent, input));
}

function home() {
  const rows = paths.map(({intent, runnable, examples}) => '<li><a href="' + runnable + '">' + intent +
    '</a> · ' + examples.length + ' examples</li>').join('');
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<title>ReferenceForge Evidence Evaluators</title><style>body{font:1rem/1.6 system-ui;margin:3rem auto;padding:0 1rem;max-width:55rem}li{overflow-wrap:anywhere}a{color:#174aa3}</style>' +
    '<h1>ReferenceForge Evidence Evaluators</h1><p>Ten runnable evidence checkers for Telegraph Season II. Choose an Intent to run an example or POST your own evidence and candidate. Each check returns accept, reject, or abstain.</p>' +
    '<p>Replay uses supplied records. It does not authenticate the sources or certify pool admission. Use public examples or non-sensitive inputs.</p>' +
    '<p><a href="/catalog.json">API catalog</a> · <a href="' + archive + '">Offline reviewer ZIP</a></p><ul>' + rows + '</ul></html>',
  {headers: {...headers, 'Content-Type': 'text/html; charset=utf-8'}});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const {pathname} = url;
    if (pathname === archive && ['GET', 'HEAD'].includes(request.method)) return env.ASSETS.fetch(request);
    if (request.method === 'GET' && pathname === '/') return home();
    if (request.method === 'GET' && pathname === '/catalog.json') {
      return json({service: identity, release: release.archive_sha256, intents: paths,
        request: {method: 'POST', content_type: 'application/json', max_bytes: maxBody,
          fields: ['request', 'evidence', 'candidate'], candidate: 'Raw JSON answer encoded as a string'}});
    }
    if (request.method === 'GET' && pathname === '/health') {
      return json({service: identity, status: 'ok', archive_sha256: release.archive_sha256,
        checked_intents: EVIDENCE_INTENTS.length, public_examples: release.examples.cases.length});
    }

    const [empty, route, intent, id, ...rest] = pathname.split('/');
    if (empty !== '' || rest.length || !EVIDENCE_INTENTS.includes(intent)) return fail('NOT_FOUND', 404);
    const examples = casesByIntent[intent];
    if (route === 'examples' && id && request.method === 'GET') {
      const row = examples.find(item => item.id === id);
      return row ? json(exampleInput(row)) : fail('EXAMPLE_NOT_FOUND', 404);
    }
    if (route !== 'run' || id !== undefined) return fail('NOT_FOUND', 404);
    if (request.method === 'POST') return runSubmitted(request, intent);
    if (request.method !== 'GET') return json({error: 'METHOD_NOT_ALLOWED'}, 405, {Allow: 'GET, POST'});

    const caseId = url.searchParams.get('case');
    const row = caseId === null ? examples.find(item => item.expected === 'accept') : examples.find(item => item.id === caseId);
    if (!row) return fail('EXAMPLE_NOT_FOUND', 404);
    const result = run(intent, exampleInput(row));
    return json({example: row.id, expected: row.expected, pass: result.outcome === row.expected,
      ...result, catalog: '/catalog.json', example_input: '/examples/' + intent + '/' + row.id});
  },
};
