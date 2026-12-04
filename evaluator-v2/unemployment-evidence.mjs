import {decimal} from '../src/decimal.mjs';
import {exactNumberToken} from './exact-number-token.mjs';
import {parseUniqueJson} from './strict-json.mjs';

export const UNEMPLOYMENT_INTENT = 'MACRO_ECONOMIC_INDICATOR_GENERAL';
export const SERIES = 'SL.UEM.TOTL.ZS';
export const SOURCE_URL = 'https://api.worldbank.org/v2/en/indicator/SL.UEM.TOTL.ZS?downloadformat=csv';
const policy = 'world_bank_unemployment_country_year_v1';
const fail = code => { throw Object.assign(new Error(code), {code}); };

function readObject(raw, limit) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > limit) fail('INPUT_LIMIT');
  const value = parseUniqueJson(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('EXPECTED_OBJECT');
  return value;
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = Date.parse(day);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day;
}

export function checkUnemploymentEvidence(requestJson, snapshotJson, candidateJson) {
  let expected;
  try {
    const request = readObject(requestJson, 4096);
    const {indicator, country, year} = request;
    if (Object.keys(request).length !== 3 || indicator !== 'unemployment rate' || typeof country !== 'string' || !/^[A-Za-z]{3}$/.test(country) ||
        !Number.isInteger(year) || year < 1960 || year > 2100) fail('UNSUPPORTED_REQUEST');
    const snapshot = readObject(snapshotJson, 1048576);
    if (snapshot.source_url !== SOURCE_URL || snapshot.series !== SERIES ||
        !validDay(snapshot.release) ||
        !Array.isArray(snapshot.rows)) fail('INVALID_SNAPSHOT');
    const rows = snapshot.rows.filter(row => row?.country === country.toUpperCase() && row.year === year);
    if (rows.length === 0 || (rows.length === 1 && rows[0].rate_pct === null)) fail('MISSING_SERIES_VALUE');
    if (rows.length !== 1 || typeof rows[0].rate_pct !== 'string') fail('AMBIGUOUS_SERIES_VALUE');
    expected = decimal(rows[0].rate_pct);
    if (expected.n < 0n || expected.n > 100n * expected.d) fail('INVALID_SERIES_VALUE');
  } catch (error) {
    return {policy, outcome: 'abstain', refusal: error.code ?? 'INVALID_EVIDENCE', source_authenticity_verified: false};
  }

  try {
    const {answer, ratio} = exactNumberToken(candidateJson, 'rate_pct');
    if (Object.keys(answer).length !== 1) fail('UNSUPPORTED_ANSWER_FIELDS');
    if (ratio.n * expected.d !== expected.n * ratio.d) fail('RATE_MISMATCH');
  } catch (error) {
    return {policy, outcome: 'reject', reason: error.code ?? 'INVALID_ANSWER', source_authenticity_verified: false};
  }
  return {policy, outcome: 'accept', source_authenticity_verified: false};
}
