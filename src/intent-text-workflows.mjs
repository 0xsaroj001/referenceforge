import { calendarDate, demandRoute, inputText, parameter, refuse, sourceCheck } from './demand-sources.mjs';

function draft({ prompt }, { answer }) {
  const request = inputText(prompt, 'draft request');
  const payment = /^write (?:a )?payment reminder for invoice ([A-Z][A-Z0-9-]{0,20}) due on (\d{4}-\d{2}-\d{2})\.?$/i.exec(request);
  const receipt = /^write (?:a )?receipt request for invoice ([A-Z][A-Z0-9-]{0,20})\.?$/i.exec(request);
  if (payment && calendarDate(payment[2])) {
    const [, invoice, dueDate] = payment;
    const brief = `Please pay invoice ${invoice.toUpperCase()} by ${dueDate}.`;
    const text = `${brief} If you already paid, please reply with the payment reference so we can update our records.`;
    return answer({ text, brief, title: `Payment reminder for ${invoice.toUpperCase()}` }, { scope: 'Draft from exact caller-supplied invoice identifier and date.' }, []);
  }
  if (receipt) {
    const invoice = receipt[1].toUpperCase();
    const brief = `Please send the payment receipt for invoice ${invoice}.`;
    return answer({ text: `${brief} Please include the payment date and reference number.`, brief, title: `Receipt request for ${invoice}` },
      { scope: 'Draft from the caller-supplied invoice identifier.' }, []);
  }
  refuse('UNSUPPORTED_DRAFT_REQUEST', 'Use Write a receipt request for invoice INV-42 or Write a payment reminder for invoice INV-42 due on YYYY-MM-DD.');
}

const sentimentCues = new Map([
  ['happy', 1], ['satisfied', 1], ['impressed', 1], ['pleased', 1], ['grateful', 1],
  ['unhappy', -1], ['dissatisfied', -1], ['disappointed', -1], ['frustrated', -1], ['annoyed', -1],
  ['excellent', 1], ['great', 1], ['good', 1], ['helpful', 1], ['fantastic', 1], ['friendly', 1],
  ['bad', -1], ['poor', -1], ['rude', -1], ['terrible', -1], ['awful', -1], ['unhelpful', -1],
  ['neutral', 0], ['indifferent', 0]
]);

const opinionPattern = /^(?:i am|i'm|i feel|we are|we're|we feel)\s+(not\s+)?(?:(?:very|quite|really|somewhat)\s+)?([a-z]+)(?:\s+(?:with|about|by|because of)\s+.{1,120})?$/i;
const serviceSubject = '(?:the |our |my )?(?:customer support|customer service|service|support|delivery|shipping|product|refund|checkout(?: experience)?|staff|packaging|experience)';
const serviceOpinion = new RegExp('^' + serviceSubject + ' (?:is|was|were|are|felt|has been) (not )?(?:(?:very|quite|really|somewhat) )?([a-z]+)$', 'i');
const servicePreference = new RegExp('^(?:i|we) (love|loved|hate|hated|like|liked|dislike|disliked) ' + serviceSubject + '$', 'i');

function serviceSentiment({ text }, { answer }) {
  const feedback = inputText(text, 'service feedback').replace(/’/g, "'")
    .replace(/\b(was|were|is|are)n't\b/gi, '$1 not').replace(/\s+/g, ' ');
  const clauses = feedback.split(/[.!]\s*|[;,]\s*(?:but\s+)?|\s+but\s+/i).filter(Boolean);
  if (!clauses.length) refuse('UNSUPPORTED_FEEDBACK', 'Supply an explicit first-person support opinion.');
  const scores = [];
  for (const clause of clauses) {
    const text = clause.trim();
    const preference = servicePreference.exec(text);
    if (preference) {
      scores.push(/^(?:love|like)/i.test(preference[1]) ? 1 : -1);
      continue;
    }
    const match = opinionPattern.exec(text) ?? serviceOpinion.exec(text);
    if (!match || !sentimentCues.has(match[2].toLowerCase())) {
      refuse('UNSUPPORTED_FEEDBACK', 'Supply an explicit service opinion such as The delivery was excellent.');
    }
    const score = sentimentCues.get(match[2].toLowerCase());
    scores.push(match[1] ? -score : score);
  }
  const positive = scores.includes(1), negative = scores.includes(-1);
  const sentiment = positive && negative ? 'Mixed' : positive ? 'Positive' : negative ? 'Negative' : 'Neutral';
  return answer({ sentiment, score: scores.reduce((sum, score) => sum + score, 0) / scores.length,
    reason: `Matched ${scores.length} explicit service opinion ${scores.length === 1 ? 'clause' : 'clauses'}.` },
  { scope: 'Explicit service opinions with negation and mixed clauses. Scores average the matched clause directions.' }, []);
}

function validCardDigits(candidate) {
  const digits = candidate.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19 || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  for (let index = digits.length - 1; index >= 0; index--) {
    const digit = Number(digits[index]);
    const adjusted = (digits.length - 1 - index) % 2 ? 2 * digit : digit;
    sum += adjusted > 9 ? adjusted - 9 : adjusted;
  }
  return sum % 10 === 0;
}

function supportModeration({ text }, { answer }) {
  const request = /^public support message:\s*(.+)$/i.exec(inputText(text, 'support message'));
  if (!request) refuse('UNSUPPORTED_MODERATION_SCOPE', 'Prefix the text with Public support message: to check for common credential disclosures.');
  const message = request[1], categories = [];
  if (/\b(?:github_pat_[A-Za-z0-9_]{60,}|gh[pousr]_[A-Za-z0-9]{32,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk_live_[A-Za-z0-9]{20,})\b/.test(message)) categories.push('credential_pattern');
  if (/\b(?:password|passphrase)\s*(?::|=)\s*[^\s,;]{8,}/i.test(message)) categories.push('password_disclosure');
  if ([...message.matchAll(/(?<!\d)\d(?:[ -]?\d){12,18}(?![ -]?\d)/g)].some(([candidate]) => validCardDigits(candidate))) {
    categories.push('payment_card_like_value');
  }
  const flagged = categories.length > 0;
  return answer({ verdict: flagged ? 'Flagged' : 'Safe', flagged, categories,
    reason: flagged ? 'A potential credential or payment-card value requires redaction.' : 'No credential or card pattern matched the scoped rules.' },
  { scope: 'Public support message screening for visible high-risk credential patterns and check-digit-valid card-like values.' }, []);
}

function reviewTsConfig({ code }, { answer }) {
  const text = inputText(code, 'configuration');
  let config;
  try { config = JSON.parse(text); } catch { refuse('UNSUPPORTED_CODE_REVIEW', 'Use a strict JSON TypeScript compiler configuration.'); }
  if (!config || Object.keys(config).some(name => !['compilerOptions', 'include', 'exclude', 'files', '$schema'].includes(name)) ||
      !config.compilerOptions || Array.isArray(config.compilerOptions) || typeof config.compilerOptions !== 'object') {
    refuse('UNSUPPORTED_CODE_REVIEW', 'Use a standalone TypeScript compiler configuration with compilerOptions.');
  }
  const { compilerOptions: options } = config;
  const findings = [];
  if (options.strict !== true) findings.push('Enable strict checking for this standalone configuration.');
  for (const [setting, advice] of [['strictNullChecks', 'Keep strict null checks enabled.'], ['noImplicitAny', 'Keep implicit-any checking enabled.'],
    ['useUnknownInCatchVariables', 'Keep catch variables typed as unknown.']]) {
    if (options[setting] === false) findings.push(advice);
  }
  const notes = options.noUncheckedIndexedAccess === true ? [] : ['Consider checking indexed values for undefined.'];
  const verdict = findings.length ? 'Request changes' : notes.length ? 'Comment' : 'Approve';
  return answer({ verdict, findings: [...findings, ...notes], summary: `Reviewed ${Object.keys(options).length} TypeScript compiler options against the published strictness rules.` },
    { scope: 'Review standalone JSON TypeScript configuration for selected compiler strictness settings.' }, []);
}

async function verifyPaperTitle({ text }, { read, answer }) {
  const supplied = /^DOI\s+(10\.\d{4,9}\/[A-Za-z0-9_.;()/:+-]{1,90})\s*\|\s*(.{2,145})$/i.exec(inputText(text, 'document title claim'));
  if (!supplied) refuse('UNSUPPORTED_TEXT_PROVENANCE', 'Use DOI 10.xxxx/identifier | exact published title.');
  const [, doi, proposedTitle] = supplied;
  const { data, source } = await read('https://api.crossref.org/works/' + encodeURIComponent(doi), { limit: 262_144 });
  const item = data?.message;
  sourceCheck(data?.status === 'ok' && item?.DOI?.toLowerCase() === doi.toLowerCase() &&
    typeof item.title?.[0] === 'string' && item.title[0].length <= 512);
  const compare = value => value.normalize('NFKC').replace(/<\/?(?:i|b|em|strong)>/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const match = compare(proposedTitle) === compare(item.title[0]);
  return answer({ verdict: match ? 'Authentic' : 'Unverifiable',
    reasons: [match ? 'The title matches the DOI record published in Crossref.' : 'The supplied title differs from this DOI record.'],
    confidence: match ? 1 : 0 }, { scope: 'Verify against the publisher-deposited Crossref title for the specified DOI.' },
  [source], { doi: item.DOI, published_title: item.title[0] });
}

export const textWorkflowEndpoints = [
  demandRoute('TEXT_GENERATION_GENERAL', 'draft-invoice-message', [3, 3], 'Draft a receipt request or a dated payment reminder from a specific invoice reference.',
    [parameter('prompt', 'Write a receipt request for invoice INV-42, or Write a payment reminder for invoice INV-42 due on YYYY-MM-DD.')],
    { text: null, title: null, brief: null }, draft),
  demandRoute('SENTIMENT_ANALYSIS_GENERAL', 'support-feedback-sentiment', [4, 4], 'Classify explicit first-person service feedback with negation and mixed opinions.',
    [parameter('text', 'Explicit feedback, for example I am happy with delivery, but I am frustrated with support.')],
    { sentiment: null, score: 'score (-1 to 1)', reason: null }, serviceSentiment),
  demandRoute('CONTENT_MODERATION_GENERAL', 'screen-support-message', [4, 4], 'Check public support messages for credential disclosures and card-like values.',
    [parameter('text', 'Prefix a public support message with Public support message:. Use synthetic data for tests.')],
    { verdict: null, flagged: null, categories: null, reason: null }, supportModeration),
  demandRoute('CODE_REVIEW_GENERAL', 'typescript-config-review', [3, 3], 'Review strictness choices in a standalone TypeScript tsconfig JSON object.',
    [parameter('code', 'Standalone JSON tsconfig with compilerOptions and no extends.')],
    { verdict: null, findings: null, summary: null }, reviewTsConfig),
  demandRoute('TEXT_AUTHENTICITY_CHECK_GENERAL', 'verify-publication-title', [3, 3], 'Verify an exact publisher-deposited title for a supplied DOI.',
    [parameter('text', 'DOI 10.xxxx/identifier | exact published title.')],
    { verdict: null, reasons: null, confidence: 'fraction (0-1)' }, verifyPaperTitle)
];
