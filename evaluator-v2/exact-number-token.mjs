import {decimal} from '../src/decimal.mjs';
import {parseUniqueJson} from './strict-json.mjs';

// Read the original decimal token after checking the complete JSON object for
// duplicate keys. Callers limit the allowed fields and check the reference range.
export function exactNumberToken(raw, field, {signed = false} = {}) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 32768) throw new Error('Expected bounded raw JSON');
  const answer = parseUniqueJson(raw);
  if (!answer || Array.isArray(answer) || typeof answer !== 'object' || !Object.hasOwn(answer, field) ||
      typeof answer[field] !== 'number' || !Number.isFinite(answer[field])) throw new Error('Expected a numeric field');
  const sources = new WeakMap();
  let answerToken;
  JSON.parse(raw, function (key, value, context) {
    if (key === field && typeof value === 'number') sources.set(this, context.source);
    if (key === '') answerToken = sources.get(value);
    return value;
  });
  if (!answerToken || (!signed && answerToken.startsWith('-'))) throw new Error('Expected a nonnegative value');
  return {answer, ratio: decimal(answerToken)};
}
