import { calendarDate, createDemandSources, demandRoute, inputText, parameter, refuse, sourceCheck } from './demand-sources.mjs';
import { boundedBytes } from './onchain/rpc.mjs';

const origin = 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/';
const groups = [
  { label: 'OFAC SDN', primary: 'SDN.CSV', aliases: 'ALT.CSV', minimum: 1000 },
  { label: 'OFAC Consolidated Non-SDN', primary: 'CONS_PRIM.CSV', aliases: 'CONS_ALT.CSV', minimum: 50 }
];
const snapshotLifetimeMs = 60 * 60 * 1000;
const sdnTransferLimit = 8_388_608;
const sdnPartSize = 1_048_576;
const keysBySnapshot = new WeakMap();
export const sanctionsStoreName = 'ofac-publication-west';

export function getSanctionsStore(namespace) {
  return namespace.getByName(sanctionsStoreName, { locationHint: 'wnam' });
}

// OFAC legacy exports are headerless CSV and can contain commas or newlines in quoted fields.
export function parseOfacCsv(raw) {
  raw = raw.replace(/\x1a(?:\r?\n)?$/, '');
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  for (let index = raw.charCodeAt(0) === 0xfeff ? 1 : 0; index < raw.length; index++) {
    const char = raw[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (raw[index + 1] === '"') { field += '"'; index++; }
      else { quoted = false; closed = true; }
    } else if (char === ',' || char === '\r' || char === '\n') {
      row.push(field); field = ''; closed = false;
      if (char !== ',') {
        if (char === '\r' && raw[index + 1] === '\n') index++;
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      }
    } else if (char === '"' && field === '' && !closed) quoted = true;
    else {
      sourceCheck(!closed && char !== '"');
      field += char;
    }
  }
  sourceCheck(!quoted);
  if (row.length || field || closed) rows.push([...row, field]);
  return rows;
}

function normalizeName(name) {
  return name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).sort().join(' ');
}

function oneEdit(left, right) {
  if (Math.abs(left.length - right.length) > 1) return false;
  if (left.length > right.length) [left, right] = [right, left];
  let i = 0, j = 0, edits = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (left.length === right.length) {
      if (left[i + 1] === right[j] && left[i] === right[j + 1]) { i++; j++; }
      i++;
    }
    j++;
  }
  return edits + right.length - j <= 1;
}

function nearbyName(index, name) {
  let keysByLength = keysBySnapshot.get(index);
  if (!keysByLength) {
    keysByLength = new Map();
    for (const key of Object.keys(index)) {
      if (key.length < 5) continue;
      let bucket = keysByLength.get(key.length);
      if (!bucket) keysByLength.set(key.length, bucket = []);
      bucket.push(key);
    }
    keysBySnapshot.set(index, keysByLength);
  }
  for (const length of [name.length, name.length - 1, name.length + 1]) {
    const candidates = keysByLength.get(length);
    if (candidates?.some(key => oneEdit(key, name))) return true;
  }
  return false;
}

function downloadRedirect(filename, url) {
  const path = /^\/Published\/([a-f\d-]{36})\/(\d{4}-\d{2}-\d{2})\/([a-f\d-]{36})\/([A-Z_.]+)$/i.exec(url.pathname);
  if (url.origin !== 'https://wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com' ||
      url.username || url.password || !path || path[4] !== filename || !calendarDate(path[2])) return null;
  return { publication: path[2], revision: path[1] + '/' + path[3] };
}

async function fetchSdnParts(fetchImpl, url, options) {
  if (!downloadRedirect('SDN.CSV', new URL(url))) return fetchImpl(url, options);
  const readPart = async (start, end) => {
    const partOptions = { ...options, headers: { ...options.headers, range: `bytes=${start}-${end}` } };
    try {
      const response = await fetchImpl(url, partOptions);
      if (![429, 500, 502, 503, 504].includes(response.status) || options.signal.aborted) return response;
      void response.body?.cancel().catch(() => {});
    } catch (error) {
      if (options.signal.aborted) throw error;
    }
    return fetchImpl(url, partOptions);
  };
  const first = await readPart(0, sdnPartSize - 1);
  if (first.status !== 206) return first;
  const range = /^bytes 0-(\d+)\/(\d+)$/.exec(first.headers.get('content-range') ?? '');
  const total = Number(range?.[2]), etag = first.headers.get('etag');
  if (!Number.isSafeInteger(total) || total < 1 || total > sdnTransferLimit || !/^"[^"\r\n]+"$/.test(etag ?? '')) {
    void first.body?.cancel().catch(() => {});
    throw new Error('Invalid SDN range metadata');
  }
  async function checkedPart(response, start, end) {
    const encoding = response.headers.get('content-encoding');
    if (response.status !== 206 || response.headers.get('etag') !== etag ||
        response.headers.get('content-range') !== `bytes ${start}-${end}/${total}` || encoding && encoding !== 'identity') {
      void response.body?.cancel().catch(() => {});
      throw new Error('SDN parts refer to different snapshots');
    }
    const expected = end - start + 1, part = await boundedBytes(response, expected, options.signal);
    if (part.byteLength !== expected) throw new Error('Incomplete SDN range');
    return part;
  }
  const parts = [await checkedPart(first, 0, Math.min(sdnPartSize, total) - 1)];
  for (let offset = sdnPartSize; offset < total; offset += 3 * sdnPartSize) {
    const starts = [offset, offset + sdnPartSize, offset + 2 * sdnPartSize].filter(start => start < total);
    const batch = await Promise.allSettled(starts.map(async start => {
      const end = Math.min(start + sdnPartSize, total) - 1;
      return checkedPart(await readPart(start, end), start, end);
    }));
    const failed = batch.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    parts.push(...batch.map(result => result.value));
  }
  return new Response(new Blob(parts, { type: 'text/csv' }));
}

async function download(filename, read, timeoutMs, onFailure) {
  const result = await read(origin + filename, {
    format: 'csv', limit: sdnTransferLimit, timeoutMs, allowRedirect: url => downloadRedirect(filename, url),
    onFailure: detail => onFailure?.({ file: filename, ...detail })
  });
  sourceCheck(result.redirected);
  return { rows: parseOfacCsv(result.data), source: result.source, snapshot: result.redirected };
}

export async function prepareSanctionsSnapshot({ fetchImpl = fetch, now = Date.now, timeoutMs = 40_000, onFailure } = {}) {
  const checkedAt = now();
  const sources = createDemandSources((url, options) => fetchSdnParts(fetchImpl, url, options), now);
  const signal = AbortSignal.timeout(2 * timeoutMs + 5000);
  const read = (url, options) => sources.read(url, signal, options);
  const indexByName = new Map(), publications = [], datasets = [];
  for (const group of groups) {
    // Each listing needs both an OFAC redirect and a storage download. Keep
    // one pair in flight to leave room for both download connections.
    const settled = await Promise.allSettled([group.primary, group.aliases]
      .map(filename => download(filename, read, timeoutMs, onFailure)));
    const failure = settled.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    const [primary, aliases] = settled.map(result => result.value);
    datasets.push(primary, aliases);
    sourceCheck(primary.rows.length >= group.minimum && aliases.rows.length >= group.minimum &&
      primary.snapshot.publication <= new Date(now()).toISOString().slice(0, 10));
    if (primary.snapshot.publication !== aliases.snapshot.publication || primary.snapshot.revision !== aliases.snapshot.revision) {
      refuse('SANCTIONS_SNAPSHOT_CHANGED', 'The list and its aliases came from different releases.', 503);
    }
    publications.push({
      list: group.label, publication_date: primary.snapshot.publication, revision: primary.snapshot.revision,
      primary_rows: primary.rows.length, alias_rows: aliases.rows.length
    });
    const entries = new Map();
    for (const [id, legalName, type, program] of primary.rows) {
      sourceCheck(/^\d+$/.test(id) && legalName?.trim() && type?.trim() && program?.trim() && !entries.has(id));
      entries.set(id, { legalName, program });
    }
    function consider(id, label) {
      const key = normalizeName(label), entry = entries.get(id);
      if (!key) return;
      const matches = indexByName.get(key) ?? new Map();
      const identity = group.label + '/' + id;
      if (!matches.has(identity)) matches.set(identity,
        `${entry.legalName.trim()} | ${group.label} #${id} | ${entry.program.trim()}${label === entry.legalName ? '' : ' | alias ' + label.trim()}`);
      indexByName.set(key, matches);
    }
    for (const [id, { legalName }] of entries) consider(id, legalName);
    for (const [id, aliasId, kind, label] of aliases.rows) {
      sourceCheck(/^\d+$/.test(id) && /^\d+$/.test(aliasId) && kind?.trim() && label?.trim());
      if (!entries.has(id)) refuse('SANCTIONS_SNAPSHOT_INCONSISTENT', 'A published alias lacks its corresponding primary record.', 503);
      consider(id, label);
    }
  }
  return {
    checkedAt,
    expiresAt: checkedAt + snapshotLifetimeMs,
    publications,
    sources: datasets.map(dataset => dataset.source),
    indexByName: Object.fromEntries([...indexByName].map(([name, matches]) => [name, [...matches.values()]]))
  };
}

async function screen({ name }, { answer, now, sanctionsSnapshot, sanctionsStore }) {
  const supplied = inputText(name, 'person or entity name'), normalized = normalizeName(supplied);
  if (normalized.length < 3 || !/\p{L}/u.test(normalized)) refuse('INVALID_SCREENING_NAME', 'Supply a person or entity name.');
  if (sanctionsStore) {
    let result;
    try { result = await getSanctionsStore(sanctionsStore).screen(supplied); }
    catch { refuse('SANCTIONS_SNAPSHOT_UNAVAILABLE', 'The verified sanctions snapshot could not be reached.', 503); }
    if (!result) refuse('SANCTIONS_SNAPSHOT_UNAVAILABLE', 'The verified sanctions snapshot could not be reached.', 503);
    if (result.failure) refuse(result.failure.code, result.failure.message, result.failure.status);
    return result;
  }
  const time = now();
  if (!Number.isFinite(sanctionsSnapshot?.checkedAt) || !Number.isFinite(sanctionsSnapshot?.expiresAt) ||
      sanctionsSnapshot.checkedAt > time || sanctionsSnapshot.expiresAt <= time ||
      sanctionsSnapshot.expiresAt - sanctionsSnapshot.checkedAt > snapshotLifetimeMs) {
    refuse('SANCTIONS_SNAPSHOT_UNAVAILABLE', 'A fresh, verified sanctions snapshot is unavailable.', 503);
  }
  const { indexByName, publications, sources, checkedAt, expiresAt } = sanctionsSnapshot;
  if (!indexByName || typeof indexByName !== 'object' || Array.isArray(indexByName) ||
      !Array.isArray(publications) || publications.length !== groups.length ||
      !Array.isArray(sources) || sources.length !== 2 * groups.length) {
    refuse('SANCTIONS_SNAPSHOT_UNAVAILABLE', 'The snapshot did not cover both sanctions lists and their aliases.', 503);
  }
  const exact = Object.hasOwn(indexByName, normalized) ? indexByName[normalized] : [];
  if (!Array.isArray(exact) || exact.some(match => typeof match !== 'string' || !match.trim())) {
    refuse('SANCTIONS_SNAPSHOT_UNAVAILABLE', 'The snapshot contained a malformed name record.', 503);
  }
  if (!exact.length && (!normalized.includes(' ') || !normalized.split(' ').some(part => /\p{L}{2}/u.test(part)))) {
    refuse('SANCTIONS_NAME_REVIEW', 'Supply the full name for a negative lookup.');
  }
  if (!exact.length && nearbyName(indexByName, normalized)) refuse('SANCTIONS_NAME_REVIEW', 'A nearby spelling requires manual review before a name result can be returned.');
  return answer({
    name: supplied, matched: exact.length > 0, matches: exact.slice(0, 20),
    lists: groups.map(group => group.label), match_score: exact.length > 0 ? 1 : 0
  }, { scope: 'Exact normalized name or alias on the two named OFAC lists. Near spelling matches require review. Name evidence alone cannot determine identity or clearance.' },
  sources, {
    publications, total_name_matches: exact.length, name_match_only: true, identity_review_required: exact.length > 0,
    snapshot_checked_at: new Date(checkedAt).toISOString(),
    snapshot_expires_at: new Date(expiresAt).toISOString()
  });
}

export const sanctionsEndpoint = demandRoute('SANCTIONS_SCREENING_MATCH_GENERAL', 'sanctions-screen', [3, 3],
  'Check exact names and aliases against official OFAC SDN and consolidated non-SDN data. A name match requires identity review.',
  [parameter('name', 'Full person or entity name for a scoped OFAC list check.')],
  { name: null, matched: null, matches: null, lists: null, match_score: 'fraction (0-1)' }, screen);
