import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createDemandExpansion } from '../src/demand-expansion.mjs';
import { prepareSanctionsSnapshot } from '../src/top-demand-sanctions.mjs';
import { createV2Handler } from '../src/v2.mjs';

const check = process.argv[2] === '--check' && process.argv.length === 3;
assert(check || process.argv.length === 2, 'Use --check to replay live source evidence without seeding a Worker.');
const directory = resolve(import.meta.dirname, '../dist/ofac');
const destination = resolve(directory, 'sanctions-snapshot.json');
const started = Date.now();
const snapshot = await prepareSanctionsSnapshot({ onFailure: failure => console.error(JSON.stringify(failure)) });
const evidence = {
  checked_at: new Date(snapshot.checkedAt).toISOString(),
  expires_at: new Date(snapshot.expiresAt).toISOString(),
  refresh_ms: Date.now() - started,
  names: Object.keys(snapshot.indexByName).length,
  publications: snapshot.publications,
  sources: snapshot.sources
};

if (check) {
  const cases = [
    { name: 'Lazarus Group', status: 200, matched: true, entry: 'OFAC SDN #27307' },
    { name: 'ReferenceForge Release Fixture 4e3b', status: 200, matched: false },
    { name: 'Lazaruz Group', status: 422, code: 'SANCTIONS_NAME_REVIEW' },
    { name: 'Lazarus Group', status: 503, code: 'SANCTIONS_SNAPSHOT_UNAVAILABLE', expired: true }
  ];
  evidence.cases = [];
  for (const { name, status, matched, entry, code, expired } of cases) {
    const missionExpansion = createDemandExpansion({ sanctionsSnapshot: snapshot, now: expired ? () => snapshot.expiresAt : Date.now });
    const handler = createV2Handler({ missionExpansion });
    const url = new URL('/v2/sanctions-screen', 'https://example.test');
    url.searchParams.set('name', name);
    const started = performance.now();
    const response = await handler(new Request(url));
    const body = await response.json();
    const elapsed_ms = Math.round((performance.now() - started) * 10) / 10;
    assert.equal(response.status, status);
    assert.equal(body.matched, matched);
    assert.equal(body.error?.code, code);
    if (entry) assert(body.matches.some(match => match.includes(entry)));
    if (matched !== undefined) assert.equal(body.evidence.identity_review_required, matched);
    evidence.cases.push({ name, status, elapsed_ms, matched, matches: body.matches, lists: body.lists, code, identity_review_required: body.evidence?.identity_review_required });
  }
  const report = resolve(import.meta.dirname, '../reports/provider-submission');
  await mkdir(report, { recursive: true });
  await writeFile(resolve(report, 'priority-sanctions-readback.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence, null, 2));
} else {
  const bytes = JSON.stringify(snapshot) + '\n';
  const temporary = resolve(directory, randomUUID() + '.tmp');
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(JSON.stringify({
    destination,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    ...evidence
  }, null, 2));
}
