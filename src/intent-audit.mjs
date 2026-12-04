import { formatRatio } from './decimal.mjs';
import { calendarDate, demandRoute, inputText, parameter, refuse } from './demand-sources.mjs';
import { digest } from './onchain/rpc.mjs';

function matchInput(value, field, pattern, syntax) {
  const match = pattern.exec(inputText(value, field));
  if (!match) refuse('UNSUPPORTED_INPUT_FORMAT', syntax);
  return match;
}

async function sla({ service, period }, { answer }) {
  const [, name, start, end, unavailable, target] = matchInput(period, 'period',
    /^([A-Za-z0-9_.-]{1,40})\|(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})\|(\d{1,10})\|(\d{1,3}(?:\.\d{1,6})?)$/,
    'Use SERVICE|START/END|DOWNTIME_SECONDS|TARGET_PERCENT.');
  const identity = inputText(service, 'service');
  const elapsed = (Date.parse(end) - Date.parse(start)) / 1000;
  if (identity !== name || !calendarDate(start) || !calendarDate(end) || elapsed <= 0 || elapsed > 366 * 86400 ||
      Number(unavailable) > elapsed || Number(target) > 100) {
    refuse('INVALID_SLA_PERIOD', 'Match service identity and supply a valid UTC interval, downtime and percentage.');
  }
  const up = BigInt(elapsed) - BigInt(unavailable);
  const total = BigInt(elapsed);
  const [integral, fractional = ''] = target.split('.');
  const targetScaled = BigInt(integral + fractional.padEnd(6, '0'));
  return answer({
    service: identity, uptime_pct: Number(formatRatio(up * 100n, total, 6)), sla_target_pct: Number(target),
    compliant: up * 100_000_000n >= total * targetScaled, period: start + '/' + end
  }, { scope: 'Calculates SLA compliance from caller-supplied aggregate downtime and target over an exclusive-end UTC interval.' },
  [], { input_sha256: await digest(period), downtime_seconds: Number(unavailable) });
}

async function authenticity({ document }, { answer }) {
  const parsed = typeof document === 'string' && /^sha256:([a-f0-9]{64})\|([\s\S]{1,175})$/i.exec(document);
  if (!parsed) refuse('UNSUPPORTED_INPUT_FORMAT', 'Use sha256:TRUSTED_REFERENCE_DIGEST|EXACT_UTF8_DOCUMENT_TEXT.');
  const [, expected, payload] = parsed;
  const sha = await digest(payload);
  const authentic = sha === expected.toLowerCase();
  return answer({
    document: 'Inline UTF-8 text', authentic, verdict: authentic ? 'Authentic' : 'Inconclusive',
    evidence: ['Expected SHA-256 ' + expected.toLowerCase(), 'Observed SHA-256 ' + sha]
  }, { scope: 'Verifies exact UTF-8 bytes against the caller’s trusted reference digest. A different digest fails the integrity check.' },
  [], { input_sha256: sha });
}

async function classify({ text, categories }, { answer }) {
  const sample = inputText(text, 'text').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const definitions = inputText(categories, 'classification rules').split(';');
  if (definitions.length < 2 || definitions.length > 8) refuse('INVALID_CLASSIFICATION_RULES', 'Supply two to eight category:keyword rules.');
  const names = new Set();
  const matched = [];
  for (const rule of definitions) {
    const [, name, word] = matchInput(rule, 'rule', /^([a-z][a-z0-9_-]{0,23}):([\p{L}\p{N}]{2,25})$/iu,
      'Use category:keyword rules separated by semicolons.');
    if (names.has(name.toLowerCase())) refuse('INVALID_CLASSIFICATION_RULES', 'Each category must be unique.');
    names.add(name.toLowerCase());
    if (sample.includes(word.toLowerCase())) matched.push([name, word]);
  }
  if (matched.length !== 1) refuse('AMBIGUOUS_CLASSIFICATION', 'Exactly one supplied keyword rule must match.');
  const [[category, word]] = matched;
  return answer({ category, reason: 'Matched the whole-word rule for ' + word + '.' },
    { scope: 'Deterministic classification under the caller’s explicit keyword taxonomy.' }, []);
}

async function evaluate({ task, output }, { answer }) {
  const [, required] = matchInput(task, 'task', /^json_keys:([a-z][a-z0-9_]*(?:,[a-z][a-z0-9_]*){0,7})$/,
    'Use json_keys:key1,key2 to evaluate exact JSON output keys.');
  const expected = required.split(',');
  if (new Set(expected).size !== expected.length) refuse('INVALID_EVALUATION_RULES', 'Use unique required keys.');
  let found = [];
  let validObject = false;
  try {
    const parsed = JSON.parse(inputText(output, 'output'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      found = Object.keys(parsed);
      validObject = true;
    }
  } catch {}
  const missing = expected.filter(key => !found.includes(key));
  const extra = found.filter(key => !expected.includes(key));
  const errors = validObject ? [...missing.map(key => 'Missing ' + key), ...extra.map(key => 'Unexpected ' + key)] : ['Expected a JSON object'];
  const score = validObject ? Math.max(0, Math.round(10 * (expected.length - missing.length - extra.length) / expected.length)) : 0;
  const rating = score === 10 ? 'Excellent' : score >= 8 ? 'Good' : score >= 6 ? 'Acceptable' : score > 0 ? 'Poor' : 'Fails';
  return answer({ rating, score, strengths: found.filter(key => expected.includes(key)).map(key => 'Present ' + key), errors },
    { scope: 'Exact parsed JSON object-key conformance to the supplied rubric. Values are outside this check.' }, []);
}

async function ticket({ ticket }, { answer }) {
  const [, id, state, confirmation, outcome] = matchInput(ticket, 'ticket',
    /^([A-Z0-9-]{1,32})\|(closed|open|pending)\|(confirmed|unconfirmed)\|([^|]{3,130})$/,
    'Supply TICKET-ID|closed/open/pending|confirmed/unconfirmed|RECORDED_OUTCOME.');
  const resolved = state === 'closed' && confirmation === 'confirmed';
  return answer({ resolved, resolution: outcome, steps: ['Ticket status: ' + state, 'Customer confirmation: ' + confirmation],
    sources: ['Caller-supplied ticket ' + id], brief: resolved ? 'Closed with customer confirmation.' : 'Closure and customer confirmation are required.' },
  { scope: 'Checks the supplied service desk record against an explicit closed-and-confirmed rule.' }, [], { input_sha256: await digest(ticket) });
}

async function obligations({ contract }, { answer }) {
  const [, reference, asOf, entries] = matchInput(contract, 'contract',
    /^([A-Z0-9-]{1,24})\|(\d{4}-\d{2}-\d{2})\|(.{1,215})$/,
    'Use CONTRACT-ID|AS-OF-DATE|DELIVERABLE:DUE-DATE:DONE-DATE-or-pending;...');
  if (!calendarDate(asOf)) refuse('INVALID_CONTRACT_DATE', 'Supply a valid review date.');
  const rows = entries.split(';');
  if (rows.length > 8) refuse('INVALID_OBLIGATIONS', 'Supply at most eight distinct obligations.');
  const ids = new Set();
  const items = rows.map(row => {
    const [, id, due, actual] = matchInput(row, 'obligation',
      /^([A-Z0-9-]{1,24}):(\d{4}-\d{2}-\d{2}):(pending|\d{4}-\d{2}-\d{2})$/,
      'Supply DELIVERABLE:DUE-DATE:DONE-DATE-or-pending.');
    if (ids.has(id) || !calendarDate(due) || (actual !== 'pending' && (!calendarDate(actual) || actual > asOf))) {
      refuse('INVALID_OBLIGATIONS', 'Obligation identifiers and dates must be consistent.');
    }
    ids.add(id);
    const status = actual === 'pending' ? (due < asOf ? 'overdue' : 'pending') : (actual > due ? 'late' : 'on time');
    return { status, id, due };
  });
  const breaches = items.filter(item => ['overdue', 'late'].includes(item.status)).length;
  const verdict = breaches === 0 ? 'Compliant' : breaches === items.length ? 'Non-compliant' : 'Partially compliant';
  return answer({ verdict, obligations: items.map(item => item.id + ' due ' + item.due + ' is ' + item.status),
    clauses: items.map(item => reference + '/' + item.id), summary: breaches + ' of ' + items.length + ' supplied deadlines were missed.' },
  { scope: 'Compares disclosed deliverable dates with supplied deadlines. Scope is the supplied schedule.' }, [], { input_sha256: await digest(contract) });
}

export const auditEndpoints = [
  demandRoute('SLA_COMPLIANCE_GENERAL', 'sla-compliance', [4, 4], 'Calculate uptime and target attainment from supplied aggregate outages.',
    [parameter('service', 'Exact service ID, e.g. api.'), parameter('period', 'api|2026-10-01/2026-10-02|60|99.9')],
    { service: null, uptime_pct: 'percent', sla_target_pct: 'percent', compliant: null, period: null }, sla),
  demandRoute('DOCUMENT_AUTHENTICITY_GENERAL', 'document-integrity', [4, 4], 'Compare exact inline UTF-8 text against a caller-supplied trusted SHA-256.',
    [parameter('document', 'sha256:64-hex-digit-reference|exact UTF-8 text.')],
    { document: null, authentic: null, verdict: null, evidence: null }, authenticity),
  demandRoute('TEXT_CLASSIFICATION_GENERAL', 'classify-rules', [3, 3], 'Assign a label under caller-supplied whole-word rules when exactly one matches.',
    [parameter('text', 'Short text to classify.'), parameter('categories', 'billing:invoice;shipping:parcel')],
    { category: null, reason: null }, classify, ['confidence']),
  demandRoute('LLM_OUTPUT_EVALUATION_GENERAL', 'evaluate-json-output', [3, 3], 'Grade a structured output against exact expected JSON object keys.',
    [parameter('task', 'json_keys:title,summary'), parameter('output', 'JSON object to grade.')],
    { rating: null, score: 'score (0-10)', strengths: null, errors: null }, evaluate),
  demandRoute('CUSTOMER_TICKET_RESOLUTION_GENERAL', 'ticket-resolution', [4, 4], 'Check service desk closure and recorded customer confirmation.',
    [parameter('ticket', 'TICKET-ID|closed/open/pending|confirmed/unconfirmed|RECORDED_OUTCOME')],
    { resolved: null, resolution: null, steps: null, sources: null, brief: null }, ticket),
  demandRoute('CONTRACT_OBLIGATION_AUDIT_GENERAL', 'audit-deadlines', [3, 3], 'Check supplied deliverable completion dates against explicit deadlines.',
    [parameter('contract', 'CONTRACT-ID|AS-OF-DATE|DELIVERABLE:DUE-DATE:DONE-DATE-or-pending;...')],
    { verdict: null, obligations: null, clauses: null, summary: null }, obligations)
];
