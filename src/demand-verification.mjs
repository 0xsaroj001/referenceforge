import { isIP } from 'node:net';
import { calendarDate, demandRoute, httpsLink, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';

const norwegianRegistry = 'https://data.brreg.no/enhetsregisteret/api/enheter';
const countryAliases = new Map(Object.entries({ NOR: 'NO', NORWAY: 'NO', NORGE: 'NO', UK: 'GB', GBR: 'GB',
  'UNITED KINGDOM': 'GB', 'GREAT BRITAIN': 'GB', USA: 'US', 'UNITED STATES': 'US', 'UNITED STATES OF AMERICA': 'US' }));
const canonicalName = value => value.normalize('NFC').trim().toUpperCase().replace(/\s+/g, ' ');
const registeredText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);

async function norwegianCompany(id, read) {
  if (!/^[1-9]\d{8}$/.test(id)) refuse('INVALID_ORGANIZATION_NUMBER', 'Use the exact nine-digit Norwegian organization number.');
  const check = (11 - [...id.slice(0, 8)].reduce((sum, digit, index) => sum + Number(digit) * [3, 2, 7, 6, 5, 4, 3, 2][index], 0) % 11) % 11;
  if (check !== Number(id[8])) refuse('INVALID_ORGANIZATION_NUMBER', 'The organization number checksum is invalid.');
  const { data, source } = await read(norwegianRegistry + '/' + id);
  const address = data?.forretningsadresse, date = data?.stiftelsesdato ?? data?.registreringsdatoEnhetsregisteret;
  const flags = ['konkurs', 'underAvvikling', 'underTvangsavviklingEllerTvangsopplosning'];
  sourceCheck(data?.organisasjonsnummer === id && typeof data.navn === 'string' && data.navn.length > 0 &&
    flags.every(flag => typeof data[flag] === 'boolean') && calendarDate(date) &&
    (!data.slettedato || calendarDate(data.slettedato)) && Array.isArray(address?.adresse) &&
    address.adresse.length > 0 && address.adresse.every(line => typeof line === 'string') &&
    address.landkode === 'NO' && typeof address.postnummer === 'string' && typeof address.poststed === 'string');
  const record = {
    legal_name: data.navn, registration_id: id, active: !data.slettedato && flags.every(flag => !data[flag]),
    jurisdiction: 'NO', registered_address: [...address.adresse, address.postnummer + ' ' + address.poststed, 'Norway'].join(', '),
    incorporated: date
  };
  return { record, source, vatRegistered: data.registrertIMvaregisteret, deleted: Boolean(data.slettedato), data };
}

async function norwegianCompanyByName(name, read) {
  if (!registeredText(name, 180) || !/\p{L}/u.test(name)) refuse('INVALID_COMPANY_NAME', 'Use a Norwegian registered legal name or a nine-digit organization number.');
  const { data, source } = await read(queryUrl(norwegianRegistry, { navn: name, navnMetodeForSoek: 'FORTLOEPENDE', size: 20 }), { limit: 524_288 });
  const page = data?.page;
  const rows = data?._embedded?.enheter ?? [];
  sourceCheck(page?.number === 0 && Number.isSafeInteger(page.totalPages) && page.totalPages >= 0 &&
    Number.isSafeInteger(page.totalElements) && page.totalElements >= 0 && Array.isArray(rows));
  if (page.totalPages > 1) refuse('REGISTRY_NAME_TOO_BROAD', 'The name search spans multiple pages. Supply the exact organization number.');
  sourceCheck(page.totalElements === rows.length && rows.every(row => registeredText(row?.navn, 200) && /^[1-9]\d{8}$/.test(row.organisasjonsnummer)));
  const exact = rows.filter(row => canonicalName(row.navn) === canonicalName(name));
  if (exact.length !== 1) refuse(exact.length ? 'REGISTRY_NAME_AMBIGUOUS' : 'REGISTRY_NAME_NOT_FOUND', 'The register did not identify exactly one entity with that legal name. Supply its organization number.');
  const record = await norwegianCompany(exact[0].organisasjonsnummer, read);
  if (canonicalName(record.record.legal_name) !== canonicalName(name)) refuse('REGISTRY_SOURCE_DISAGREEMENT', 'The search and entity record disagree on the legal name.', 503);
  return { ...record, sources: [source, record.source] };
}

function validLei(lei) {
  if (!/^[A-Z0-9]{18}\d{2}$/.test(lei)) return false;
  const digits = lei.replace(/[A-Z]/g, letter => String(letter.charCodeAt(0) - 55));
  return BigInt(digits) % 97n === 1n;
}

async function leiCompany(lei, name, jurisdiction, read, answer) {
  if (!validLei(lei)) refuse('INVALID_LEI', 'Supply a valid 20-character LEI.');
  const { data, source } = await read('https://api.gleif.org/api/v1/lei-records/' + lei, { limit: 131_072 });
  const { entity, registration } = data?.data?.attributes ?? {};
  const address = entity?.legalAddress, legalName = entity?.legalName?.name;
  const legalJurisdiction = entity?.jurisdiction, creationTime = entity?.creationDate;
  const addressParts = [...(Array.isArray(address?.addressLines) ? address.addressLines : []), address?.city, address?.region, address?.postalCode, address?.country].filter(Boolean);
  sourceCheck(data?.data?.id === lei && data?.data?.type === 'lei-records' && data.data.attributes.lei === lei &&
    registeredText(legalName, 300) && /^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/.test(legalJurisdiction) &&
    /^[A-Z]{2}$/.test(address?.country) && Array.isArray(address.addressLines) && address.addressLines.length > 0 &&
    address.addressLines.length <= 8 && addressParts.every(value => registeredText(value, 200)) &&
    typeof creationTime === 'string' && calendarDate(creationTime.slice(0, 10)) && ['ACTIVE', 'INACTIVE'].includes(entity.status) &&
    ['ISSUED', 'LAPSED', 'RETIRED', 'PENDING_TRANSFER', 'PENDING_ARCHIVAL'].includes(registration?.status));
  if (jurisdiction !== legalJurisdiction && jurisdiction !== legalJurisdiction.split('-')[0]) {
    refuse('REGISTRY_JURISDICTION_MISMATCH', 'The LEI does not match the requested legal jurisdiction.');
  }
  if (name && canonicalName(name) !== canonicalName(legalName)) refuse('REGISTRY_NAME_MISMATCH', 'The LEI does not match the requested current legal name.');
  return answer({ legal_name: legalName, registration_id: lei, active: entity.status === 'ACTIVE',
    jurisdiction: legalJurisdiction, registered_address: addressParts.join(', '), incorporated: creationTime.slice(0, 10)
  }, { active: 'The legal entity status as recorded in the GLEIF LEI record. LEI renewal status is reported separately.' }, [source],
  { legal_entity_status: entity.status, lei_registration_status: registration.status,
    registration_authority: entity.registeredAt?.id ?? null, local_registration_id: entity.registeredAs ?? null });
}

async function company({ company, jurisdiction }, { read, answer }) {
  const location = inputText(jurisdiction, 'jurisdiction').toUpperCase(), country = countryAliases.get(location) ?? location;
  const identifier = inputText(company, 'company name or identifier');
  const lei = /^(?:(.+)\s+\(LEI\s+([A-Z0-9]{20})\)|(?:LEI\s+)?([A-Z0-9]{20}))$/i.exec(identifier);
  if (lei && /^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/.test(country)) return leiCompany((lei[2] ?? lei[3]).toUpperCase(), lei[1], country, read, answer);
  if (country !== 'NO') refuse('UNSUPPORTED_JURISDICTION', 'Use the Norwegian register or supply an LEI and its ISO jurisdiction.');
  const id = identifier.replaceAll(' ', '');
  const { record, source, sources } = /^\d+$/.test(id) ? await norwegianCompany(id, read) : await norwegianCompanyByName(identifier, read);
  return answer(record, { active: 'Registry record without deletion, bankruptcy or winding-up flags. Scope is the cited Norwegian registry record.' }, sources ?? [source]);
}

async function vendorVat({ vendor, vat_number }, { read, answer }) {
  const name = inputText(vendor, 'registered legal name');
  const match = /^NO\s*(\d{9})\s*MVA$/i.exec(inputText(vat_number, 'Norwegian VAT number'));
  if (!match) refuse('UNSUPPORTED_VAT_NUMBER', 'Use a Norwegian VAT number in the format NO923609016MVA.');
  const { record, source, vatRegistered, deleted } = await norwegianCompany(match[1], read);
  const normalized = value => value.normalize('NFC').toLocaleUpperCase('nb-NO').replace(/\s+/g, ' ');
  if (normalized(record.legal_name) !== normalized(name)) refuse('VENDOR_IDENTITY_MISMATCH', 'The legal name and registry number refer to different records.');
  sourceCheck(typeof vatRegistered === 'boolean');
  return answer({ vendor: name, vat_number: 'NO' + match[1] + 'MVA', valid: vatRegistered && !deleted,
    registered_name: record.legal_name, registered_address: record.registered_address },
  { scope: 'Norwegian public VAT registration status for the exact business name and organization number.' }, [source]);
}

const secSubmissions = 'https://data.sec.gov/submissions/';
const secLimit = 1_048_576;

function filingDates(table) {
  const dates = table?.filingDate;
  sourceCheck(Array.isArray(dates) && dates.every(calendarDate) &&
    ['form', 'accessionNumber', 'primaryDocument'].every(key => Array.isArray(table[key]) && table[key].length === dates.length));
  return dates;
}

async function filings({ entity, period }, { read, answer, now }) {
  const issuer = /^CIK\s+(\d{1,10})\s+(10-K|10-Q|8-K|20-F|40-F|6-K)(\/A)?$/i.exec(inputText(entity, 'CIK and SEC form'));
  if (!issuer || /^0+$/.test(issuer[1])) refuse('UNSUPPORTED_ENTITY', 'Use CIK <number> <SEC form>, for example CIK 320193 10-K.');
  const [start, end, ...extra] = inputText(period, 'filing period').split('/');
  const today = new Date(now()).toISOString().slice(0, 10);
  if (!calendarDate(start) || !calendarDate(end) || extra.length || start > end || end > today ||
    Date.parse(end) - Date.parse(start) > 366 * 86_400_000) refuse('INVALID_PERIOD', 'Use an inclusive past UTC date range YYYY-MM-DD/YYYY-MM-DD of at most 366 days.');
  const cik = issuer[1].padStart(10, '0'), form = (issuer[2] + (issuer[3] ?? '')).toUpperCase();
  const { data, source } = await read(`${secSubmissions}CIK${cik}.json`, { limit: secLimit });
  const recent = data?.filings?.recent, archives = data?.filings?.files;
  sourceCheck(data?.cik === cik && typeof data.name === 'string' && data.name.trim() && Array.isArray(archives));
  const archiveName = new RegExp(`^CIK${cik}-submissions-\\d{3,6}\\.json$`);
  sourceCheck(archives.every(file => file && typeof file.name === 'string' && archiveName.test(file.name) &&
    calendarDate(file.filingFrom) && calendarDate(file.filingTo) && file.filingFrom <= file.filingTo &&
    Number.isSafeInteger(file.filingCount) && file.filingCount > 0) && new Set(archives.map(file => file.name)).size === archives.length);

  const selected = archives.filter(file => file.filingFrom <= end && file.filingTo >= start);
  if (selected.length > 3) refuse('FILING_ARCHIVE_LIMIT', 'Use a narrower filing period that overlaps at most three SEC archive files.');
  const sources = [source];
  const rowsByAccession = new Map();
  function collect(table, file) {
    const dates = filingDates(table);
    if (file) sourceCheck(dates.length === file.filingCount && dates.every(date => file.filingFrom <= date && date <= file.filingTo));
    const seen = new Set();
    for (const [index, date] of dates.entries()) {
      if (date < start || date > end) continue;
      const accession = table.accessionNumber[index], document = table.primaryDocument[index], rowForm = table.form[index];
      sourceCheck(typeof rowForm === 'string' && typeof accession === 'string' && /^\d{10}-\d{2}-\d{6}$/.test(accession) && !seen.has(accession));
      seen.add(accession);
      const previous = rowsByAccession.get(accession);
      if (previous && (previous.date !== date || previous.form !== rowForm || previous.document !== document)) {
        refuse('FILING_SOURCE_DISAGREEMENT', 'The SEC index and archive returned conflicting metadata for the same accession.', 503);
      }
      rowsByAccession.set(accession, { date, accession, form: rowForm, document });
    }
  }
  collect(recent);
  for (const file of selected) {
    const archive = await read(secSubmissions + file.name, { limit: secLimit, timeoutMs: 4000 });
    collect(archive.data, file);
    sources.push(archive.source);
  }
  const rows = [...rowsByAccession.values()].filter(row => row.form === form).sort((a, b) => b.date.localeCompare(a.date));
  if (rows.length > 50) refuse('FILING_RESULT_LIMIT', 'Use a shorter filing period to keep the result complete.');
  const links = rows.map(({ accession, document }) => {
    sourceCheck(typeof document === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(document));
    return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll('-', '')}/${document}`;
  });
  return answer({
    entity: data.name + ' — ' + form, filing_count: rows.length,
    filings: rows.map(row => `${form} — ${row.date} — ${row.accession}`), urls: links
  }, { scope: 'Exact SEC issuer CIK, form and inclusive filing dates from the submissions index and its overlapping archive files.' }, sources);
}

const dnsTypes = { A: 1, AAAA: 28, CNAME: 5, MX: 15, NS: 2, TXT: 16, SOA: 6, CAA: 257, SRV: 33, PTR: 12 };
const dnsName = value => typeof value === 'string' ? value.toLowerCase().replace(/\.$/, '') : '';
const validDnsName = value => value.length <= 253 && value.includes('.') &&
  value.split('.').every(label => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/.test(label));

function dnsLookupName(value, kind) {
  const name = value.replace(/[。．｡]/g, '.');
  if (name.includes('%')) return '';
  const ip = isIP(name);
  if (ip && kind !== 'PTR') return '';
  if (ip === 4) return name.split('.').reverse().join('.') + '.in-addr.arpa';
  if (ip === 6) {
    const address = new URL('http://[' + name + ']/').hostname.slice(1, -1);
    const [left, right] = address.split('::');
    const groups = left ? left.split(':') : [];
    if (right !== undefined) {
      const tail = right ? right.split(':') : [];
      groups.push(...Array(8 - groups.length - tail.length).fill('0'), ...tail);
    }
    const nibbles = groups.map(group => group.padStart(4, '0')).join('');
    return [...nibbles].reverse().join('.') + '.ip6.arpa';
  }
  if (!/^[\p{L}\p{M}\p{N}_.-]+$/u.test(name)) return '';
  try {
    const normalized = dnsName(new URL('https://' + name).hostname);
    return isIP(normalized) ? '' : normalized;
  } catch { return ''; }
}

function dnsPresence(data, name, type) {
  sourceCheck(data?.Question?.length === 1 && dnsName(data.Question[0].name) === name && data.Question[0].type === type &&
    data.TC === false && (data.Answer === undefined || Array.isArray(data.Answer)));
  if (![0, 3].includes(data.Status)) refuse('DNS_RESOLUTION_UNAVAILABLE', 'A resolver returned neither success nor NXDOMAIN.', 503);
  const rows = data.Answer ?? [], seen = new Set();
  sourceCheck(rows.every(row => validDnsName(dnsName(row?.name)) && Number.isInteger(row.type) && typeof row.data === 'string'));
  for (let current = name; !seen.has(current);) {
    seen.add(current);
    if (rows.some(row => dnsName(row.name) === current && row.type === type && row.data.trim())) {
      sourceCheck(data.Status === 0 || type === dnsTypes.CNAME);
      return true;
    }
    const aliases = rows.filter(row => dnsName(row.name) === current && row.type === dnsTypes.CNAME);
    if (!aliases.length) return false;
    sourceCheck(aliases.length === 1 && validDnsName(dnsName(aliases[0].data)));
    current = dnsName(aliases[0].data);
  }
  sourceCheck(false);
}

async function dns({ name, record_type }, { read, answer }) {
  const kind = inputText(record_type, 'DNS record type').toUpperCase();
  const normalized = dnsLookupName(inputText(name, 'DNS name'), kind);
  if (!validDnsName(normalized) || !Object.hasOwn(dnsTypes, kind)) refuse('INVALID_DNS_QUERY', 'Supply a public DNS name and supported record type.');
  const params = { name: normalized, type: kind };
  const reads = await Promise.allSettled([
    read(queryUrl('https://dns.google/resolve', params)),
    read(queryUrl('https://cloudflare-dns.com/dns-query', params), { headers: { accept: 'application/dns-json' } })
  ]);
  const failed = reads.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  const results = reads.map(result => result.value), presence = results.map(result => dnsPresence(result.data, normalized, dnsTypes[kind]));
  if (presence[0] !== presence[1]) refuse('DNS_RESOLVER_DISAGREEMENT', 'The two public DNS resolvers disagree on record existence.', 503);
  return answer({ has_record: presence[0] }, { scope: 'Two recursive DNS views of record presence, following CNAME aliases.' }, results.map(result => result.source), {
    name: normalized, record_type: kind, response_codes: results.map(result => result.data.Status)
  });
}

// SPF is published as a TXT record on the domain and DMARC as a TXT record on _dmarc.<domain>; any other type is queried as named.
const emailRecordAliases = { SPF: { type: 'TXT' }, DMARC: { type: 'TXT', prefix: '_dmarc.' } };

async function emailDns({ domain, record_type }, ctx) {
  const requested = inputText(record_type, 'DNS record type').toUpperCase();
  const alias = emailRecordAliases[requested];
  const kind = alias?.type ?? requested;
  if (!Object.hasOwn(dnsTypes, kind)) refuse('UNSUPPORTED_EMAIL_DNS_TYPE', 'Use A, AAAA, CNAME, MX, NS, TXT, SOA, CAA, SRV, PTR, SPF or DMARC.');
  const name = alias?.prefix ? alias.prefix + inputText(domain, 'DNS name') : domain;
  const { result } = await dns({ name, record_type: kind }, ctx);
  const [first, second] = result.response_codes;
  if (first !== second) refuse('DNS_RESOLVER_DISAGREEMENT', 'The public DNS resolvers disagree on the DNS response code.', 503);
  return ctx.answer({ lookup_ok: first === 0 },
    { scope: 'Both resolvers agree on NOERROR or NXDOMAIN. NOERROR can have an empty answer.' },
    result.sources, { name: result.name, record_type: requested, response_codes: result.response_codes });
}

export const registryAndDnsEndpoints = [
  demandRoute('VENDOR_VERIFY_GENERAL', 'vendor-vat', [3, 3],
    'Check Norwegian VAT registration by exact registered legal name and Norwegian VAT number.',
    [parameter('vendor', 'Exact Norwegian registered legal name.'), parameter('vat_number', 'Use NO followed by nine digits and MVA.')],
    { vendor: null, vat_number: null, valid: null, registered_name: null, registered_address: null }, vendorVat),
  demandRoute('EMAIL_SECURITY_GENERAL', 'mail-dns-status', [3, 3],
    'Confirm agreement on the MX or TXT lookup status reported by two public DNS resolvers.',
    [parameter('domain', 'Public email domain or exact TXT owner name.'), parameter('record_type', 'Use MX or TXT.')],
    { lookup_ok: null }, emailDns)
];

async function cve({ cve_id }, { read, answer, validatedCves, now = Date.now }, allowV30 = false) {
  const id = inputText(cve_id, 'CVE identifier').toUpperCase();
  if (!/^CVE-\d{4}-\d{4,12}$/.test(id)) refuse('INVALID_CVE_ID', 'Supply a CVE identifier such as CVE-2024-3094.');
  const cacheKey = allowV30 ? id + ":triage" : id;
  const cached = validatedCves?.get(cacheKey);
  if (cached && cached.expiresAt > now()) return cached.result;
  const { data, source } = await read(queryUrl('https://services.nvd.nist.gov/rest/json/cves/2.0', { cveId: id }), {
    limit: 512_000, timeoutMs: 18_000
  });
  sourceCheck(data?.format === 'NVD_CVE' && Array.isArray(data.vulnerabilities));
  if (!data.vulnerabilities.length) refuse('CVE_NOT_FOUND', 'NVD returned no record for that identifier.');
  const record = data.vulnerabilities[0]?.cve;
  sourceCheck(data.vulnerabilities.length === 1 && record?.id === id);
  if (record.vulnStatus === 'Rejected') refuse('CVE_REJECTED', 'NVD marks this CVE as rejected.');
  const metrics = record.metrics?.cvssMetricV31 ?? [];
  sourceCheck(Array.isArray(metrics) && Array.isArray(record.descriptions) && Array.isArray(record.references) &&
    typeof record.published === 'string');
  let version = '3.1';
  let primary = metrics.filter(metric => metric?.type === 'Primary' && metric.source === 'nvd@nist.gov');
  if (allowV30 && primary.length === 0) {
    const older = record.metrics?.cvssMetricV30 ?? [];
    sourceCheck(Array.isArray(older));
    primary = older.filter(metric => metric?.type === 'Primary' && metric.source === 'nvd@nist.gov');
    version = '3.0';
  }
  const sources = [source];
  let authority = 'NVD';
  if (allowV30 && primary.length === 0 && typeof record.sourceIdentifier === 'string') {
    const candidates = metrics.filter(metric => metric?.source === record.sourceIdentifier);
    if (candidates.length === 1) {
      const published = await read('https://cveawg.mitre.org/api/cve/' + id, { limit: 524288 });
      const entry = published.data, metric = candidates[0].cvssData;
      const scores = entry?.containers?.cna?.metrics?.map(row => row.cvssV3_1).filter(Boolean);
      sourceCheck(entry?.cveMetadata?.cveId === id && entry.cveMetadata.state === 'PUBLISHED' &&
        scores?.length === 1 && scores[0].vectorString === metric?.vectorString && scores[0].baseScore === metric.baseScore &&
        scores[0].version === '3.1' && scores[0].baseSeverity === metric.baseSeverity);
      primary = candidates;
      version = '3.1';
      authority = 'CNA';
      sources.push(published.source);
    }
  }
  if (primary?.length !== 1) refuse('CVSS_UNAVAILABLE', 'An unambiguous NVD primary CVSS v3.1 score is unavailable.');
  const score = primary[0].cvssData, description = record.descriptions.find(item => item?.lang === 'en')?.value;
  const published = record.published.slice(0, 10);
  const references = [...new Set(record.references.map(ref => httpsLink(ref?.url)).filter(Boolean))].slice(0, 10);
  sourceCheck(score?.version === version && Number.isFinite(score.baseScore) && score.baseScore >= 0 && score.baseScore <= 10 &&
    ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(score.baseSeverity) && calendarDate(published) &&
    typeof description === 'string' && description.length > 0 && description.length <= 8192);
  const result = answer({
    cve_id: id, cvss_score: score.baseScore, severity: score.baseSeverity, description, published, references
  }, { coverage: authority + ' CVSS v' + version + ', with NVD description and up to ten HTTPS references.' }, sources, { vector: score.vectorString, cvss_version: version, score_authority: authority });
  if (validatedCves) {
    validatedCves.delete(cacheKey);
    if (validatedCves.size >= 64) validatedCves.delete(validatedCves.keys().next().value);
    validatedCves.set(cacheKey, { result, expiresAt: now() + 60_000 });
  }
  return result;
}

async function businessIdentity({ company }, { read, answer }) {
  const identity = inputText(company, 'Norwegian legal name or organization number');
  const match = /^(?:NO\s*)?(\d{9})$/i.exec(identity);
  if (!match && (/^[A-Z]{2}\s*\d+$/i.test(identity) || validDnsName(identity.toLowerCase()) || /[:/]/.test(identity))) {
    refuse('UNSUPPORTED_JURISDICTION', 'Supply an exact Norwegian registered legal name or organization number.');
  }
  const { record, source, sources, data, deleted } = match
    ? await norwegianCompany(match[1], read)
    : await norwegianCompanyByName(identity, read);
  const domain = typeof data.hjemmeside === 'string' ? data.hjemmeside.replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase() : '';
  const industry = data.naeringskode1;
  sourceCheck(!deleted && validDnsName(domain) && Number.isSafeInteger(data.antallAnsatte) && data.antallAnsatte >= 0 &&
    data.antallAnsatte <= 10_000_000 && typeof industry?.beskrivelse === 'string' && industry.beskrivelse.trim() &&
    /^\d{2}\.\d{3}$/.test(industry.kode));
  return answer({ company: record.legal_name, domain, employee_count: data.antallAnsatte,
    industry: industry.kode + ' ' + industry.beskrivelse, headquarters: record.registered_address },
  { scope: 'Published Norwegian registry headcount, industry classification, website and registered business address.' },
  sources ?? [source], { organization_number: record.registration_id });
}

async function triage({ cve_id }, ctx) {
  const severity = await cve({ cve_id }, ctx, true);
  const { data, source } = await ctx.read('https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json',
    { limit: 3_145_728 });
  sourceCheck(data?.title === 'CISA Catalog of Known Exploited Vulnerabilities' &&
    Array.isArray(data.vulnerabilities) && data.vulnerabilities.length === data.count);
  const listed = data.vulnerabilities.filter(row => row?.cveID === severity.answer.cve_id);
  sourceCheck(listed.length <= 1);
  return ctx.answer({ cvss_base_score: severity.answer.cvss_score },
    { scope: 'Publisher-attributed CVSS base score, with a separate exact CISA KEV listing check in evidence.' },
    [...severity.result.sources, source], { cve_id: severity.answer.cve_id, cvss_version: severity.result.cvss_version, score_authority: severity.result.score_authority, listed_in_cisa_kev: listed.length === 1,
      kev_catalog_version: data.catalogVersion });
}

async function verifyFiling({ content }, ctx) {
  const match = /^CIK (\d{1,10}) (10-K|10-Q|8-K|20-F|40-F|6-K)(\/A)? (\d{4}-\d{2}-\d{2}) ACCESSION (\d{10}-\d{2}-\d{6})$/i.exec(
    inputText(content, 'SEC filing claim'));
  if (!match) refuse('UNSUPPORTED_CONTENT', 'Use CIK 320193 10-K YYYY-MM-DD ACCESSION 0000320193-25-000079.');
  const [, cik, form, amendment = '', date, accession] = match;
  const filing = await filings({ entity: 'CIK ' + cik + ' ' + form + amendment, period: date + '/' + date }, ctx);
  const index = filing.answer.filings.findIndex(entry => entry.endsWith(' — ' + accession));
  return ctx.answer({
    verdict: index >= 0 ? 'Verified' : 'False',
    answer: index >= 0 ? 'The official SEC index records that accession, issuer, form and filing date.' :
      'The official SEC index has no matching accession for the claimed issuer, form and date.',
    evidence: [...filing.result.sources.map(source => source.source_url), ...(index >= 0 ? [filing.answer.urls[index]] : [])]
  }, { scope: 'Verifies SEC filing metadata against the submissions index and any overlapping archive files.' }, filing.result.sources);
}

export const verificationExpansionEndpoints = [
  demandRoute('B2B_IDENTITY_ENRICHMENT_GENERAL', 'business-registry-enrichment', [3, 3], 'Read firmographics by exact Norwegian organization number.',
    [parameter('company', 'Use NO 923609016.')], { company: null, domain: null, employee_count: 'employees', industry: null, headquarters: null }, businessIdentity),
  demandRoute('VULNERABILITY_TRIAGE_GENERAL', 'vulnerability-priority', [4, 4], 'Return verified NVD primary CVSS severity with evidence of an exact CISA KEV match.',
    [parameter('cve_id', 'Use an exact CVE identifier.')], { cvss_base_score: 'CVSS score (0-10)' }, triage),
  demandRoute('CONTENT_VERIFICATION_GENERAL', 'verify-sec-filing', [3, 3], 'Verify an exact SEC issuer, form, date and accession claim.',
    [parameter('content', 'CIK 320193 10-K YYYY-MM-DD ACCESSION 0000320193-25-000079')],
    { verdict: null, answer: null, evidence: null }, verifyFiling, ['confidence'])
];

export const verificationEndpoints = [
  demandRoute('CORPORATE_REGISTRY_LOOKUP_GENERAL', 'corporate-registry', [3, 3],
    'Official Norwegian entity record by exact organization number, with disclosed registry status flags.',
    [parameter('company', 'Exact nine-digit Norwegian organization number.'), parameter('jurisdiction', 'Norway or NO.')],
    { legal_name: null, registration_id: null, active: null, jurisdiction: null, registered_address: null, incorporated: null }, company),
  demandRoute('REGULATORY_FILING_MONITOR_GENERAL', 'regulatory-filings', [3, 3],
    'Count one exact SEC form for one issuer and inclusive dates in the current EDGAR submissions index.',
    [parameter('entity', 'Use CIK <number> <form>, e.g. CIK 320193 10-K.'), parameter('period', 'Inclusive YYYY-MM-DD/YYYY-MM-DD date range.')],
    { entity: null, filing_count: 'filings', filings: null, urls: null }, filings),
  demandRoute('DNS_RECORD_LOOKUP_GENERAL', 'dns-record', [3, 3],
    'Record presence agreed by Google Public DNS and Cloudflare resolvers, with CNAME support.',
    [parameter('name', 'Public DNS name.'), parameter('record_type', 'A, AAAA, CNAME, MX, NS, TXT, SOA, CAA, SRV or PTR.')],
    { has_record: null }, dns),
  demandRoute('CVE_LOOKUP_CVSS', 'cve', [1, 1],
    'Exact CVE lookup with NVD primary CVSS v3.1 and cited source metadata.',
    [parameter('cve_id', 'Exact CVE identifier.')],
    { cve_id: null, cvss_score: 'CVSS score (0-10)', severity: null, description: null, published: null, references: null }, cve)
];
