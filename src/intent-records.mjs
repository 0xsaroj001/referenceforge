import { digest } from './onchain/rpc.mjs';
import { demandRoute, inputText, parameter, refuse } from './demand-sources.mjs';

const currencyMinorUnits = new Map([['USD', 2], ['EUR', 2], ['GBP', 2], ['INR', 2], ['JPY', 0]]);

function ledgerRecord(input, field) {
  const parts = /^([A-Z0-9][A-Z0-9_-]{0,31})\|([A-Z]{3})\|((?:0|[1-9][0-9]{0,10})(?:\.[0-9]{1,2})?)$/.exec(inputText(input, field));
  if (!parts) refuse('INVALID_LEDGER_RECORD', 'Use the format INVOICE-ID|ISO-CURRENCY|AMOUNT for each record.');
  const [, id, currency, amount] = parts;
  const places = currencyMinorUnits.get(currency);
  if (places === undefined) refuse('UNSUPPORTED_CURRENCY', 'Use USD, EUR, GBP, INR, or JPY.');
  const [major, minor = ''] = amount.split('.');
  if (minor.length > places) refuse('INVALID_LEDGER_AMOUNT', 'The amount exceeds the currency minor-unit precision.');
  return { id, currency, places, total: BigInt(major + minor.padEnd(places, '0')) };
}

async function reconcile({ invoice, ledger }, { answer }) {
  const expected = ledgerRecord(invoice, 'invoice');
  const actual = ledgerRecord(ledger, 'ledger');
  if (expected.id !== actual.id) refuse('LEDGER_REFERENCE_MISMATCH', 'Both records must identify the same invoice.');
  if (expected.currency !== actual.currency) refuse('LEDGER_CURRENCY_MISMATCH', 'Both records must use the same currency.');
  const difference = actual.total - expected.total;
  const reconciled = difference === 0n;
  return answer({
    reconciled, discrepancy: Number(difference) / 10 ** expected.places,
    explanation: reconciled ? 'Invoice and ledger amounts match exactly.' : 'The ledger amount differs from the invoice amount.'
  }, { scope: 'Exact comparison of supplied invoice identity, currency and amounts. Discrepancy is ledger minus invoice.' }, [],
  { input_sha256: await digest(JSON.stringify([invoice, ledger])), currency: expected.currency, discrepancy_minor_units: difference.toString() });
}

const fieldKey = /^[a-z][a-z0-9_-]*(?: +[a-z0-9_-]+)*$/i;

function extractionKey(value) {
  return value.length <= 24 && fieldKey.test(value) ? value.toLowerCase().replace(/[ -]+/g, '_') : null;
}

function jsonExtractionEntries(record) {
  // Validate the syntax first, then read scalar tokens with their original
  // spelling so large integers and decimal amounts retain their precision.
  const invalid = () => refuse('INVALID_EXTRACTION_RECORD', 'Supply a flat JSON object with unique scalar fields.');
  try { JSON.parse(record); } catch { invalid(); }
  if (!record.endsWith('}')) invalid();
  const inner = record.slice(1, -1).trim();
  if (!inner) return [];
  const entry = /\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)\s*(,|$)/gy;
  const result = [];
  while (entry.lastIndex < inner.length) {
    const match = entry.exec(inner);
    if (!match) invalid();
    const key = JSON.parse(match[1]), value = match[2];
    result.push([key, value.startsWith('"') ? JSON.parse(value) : value, ':']);
  }
  return result;
}

function csvExtractionEntries(record) {
  const invalid = () => refuse('INVALID_EXTRACTION_RECORD', 'Supply one CSV header and one data row with matching columns.');
  function row(line) {
    const values = [];
    const cell = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/gy;
    for (;;) {
      const match = cell.exec(line);
      if (!match) invalid();
      values.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
      if (match[3] === '') return values;
    }
  }
  const rows = record.split(/\r?\n/);
  if (rows.length !== 2) invalid();
  const labels = row(rows[0]), values = row(rows[1]);
  if (labels.length !== values.length) invalid();
  return labels.map((label, i) => [label, values[i], ',']);
}

async function extract({ content, fields }, { answer }) {
  const input = inputText(fields, 'field names');
  let fieldList = input.split(',');
  if (input.startsWith('[')) {
    try { fieldList = JSON.parse(input); } catch { fieldList = null; }
  }
  if (!Array.isArray(fieldList) || fieldList.some(key => typeof key !== 'string')) {
    refuse('INVALID_EXTRACTION_FIELDS', 'Supply a comma-separated list or JSON array of field names.');
  }
  const labels = fieldList.map(key => key.trim());
  const keys = labels.map(extractionKey);
  if (!keys.length || keys.length > 8 || new Set(keys).size !== keys.length || keys.includes(null)) {
    refuse('INVALID_EXTRACTION_FIELDS', 'Use one to eight distinct field names.');
  }
  if (typeof content !== 'string' || !content.trim() || /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]|\r(?!\n)/.test(content)) {
    refuse('INVALID_PARAMETER', 'Supply a nonempty inline record.');
  }
  const record = content.trim();
  const multiline = record.includes('\n');
  const csv = multiline && /^[^=:\r\n]*,/.test(record);
  const parts = record.startsWith('{') ? jsonExtractionEntries(record)
    : csv ? csvExtractionEntries(record)
    : (multiline ? record.split(/\r?\n/).filter(line => line.trim()) : record.split(';')).map(part => {
      const entry = /^([^=:]+)([=:])(.+)$/.exec(part.trim());
      return entry ? [entry[1], entry[3], entry[2]] : ['', '', ''];
    });
  const values = new Map();
  for (const [label, raw, separator] of parts) {
    const key = extractionKey(label.trim()), value = raw.trim();
    if (!key || !value || value.length > 120 || (separator === '=' && value.includes('=')) ||
        /[\x00-\x1f\x7f]/.test(value) || values.has(key)) {
      refuse('INVALID_EXTRACTION_RECORD', 'Use unique scalar fields in flat JSON or inline labeled records.');
    }
    values.set(key, value);
  }
  if (keys.some(key => !values.has(key))) refuse('EXTRACTION_FIELD_MISSING', 'The record does not contain every requested field.');
  const entities = keys.map((key, index) => labels[index] + ': ' + values.get(key));
  const brief = entities.join('; ');
  if (Array.from(brief).length > 80) refuse('EXTRACTION_BRIEF_LIMIT', 'The complete requested values must fit in 80 characters.');
  return answer({ content: brief, entities, brief },
    { scope: 'Exact extraction of named fields from inline records.' },
    [], { input_sha256: await digest(content), extracted_fields: keys });
}

export const recordEndpoints = [
  demandRoute('INVOICE_LEDGER_RECONCILE_GENERAL', 'invoice-reconcile', [4, 4],
    'Compare amounts for one invoice and one ledger entry with matching reference and currency.',
    [parameter('invoice', 'Use INVOICE-ID|ISO-CURRENCY|AMOUNT.'), parameter('ledger', 'Use INVOICE-ID|ISO-CURRENCY|AMOUNT.')],
    { reconciled: null, discrepancy: 'currency units', explanation: null }, reconcile),
  demandRoute('CONTENT_EXTRACTION_GENERAL', 'record-extraction', [3, 3],
    'Extract exact requested values from an inline record of semicolon-separated field=value entries.',
    [parameter('content', 'Inline record, e.g. merchant=Acme; total=120.50.'), parameter('fields', 'Comma-separated exact field names.')],
    { content: null, entities: null, brief: null }, extract, ['title', 'url'])
];
