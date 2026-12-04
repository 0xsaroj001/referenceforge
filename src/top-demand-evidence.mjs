import { trialLookup } from './trial-lookup.mjs';
import { demandRoute, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';
import { verificationEndpoints } from './demand-verification.mjs';

const lookup = Object.fromEntries(verificationEndpoints.map(endpoint => [endpoint.intent, endpoint.handler]));

export async function factCheck({ claim }, context) {
  const text = inputText(claim, 'claim');
  const cve = /^(CVE-\d{4}-\d{4,12}) has an? (?:NVD )?(?:primary )?CVSS v3\.1 (?:base )?score of (\d{1,2}(?:\.\d)?)\.?$/i.exec(text);
  const filing = /^SEC CIK (\d{1,10}) filed Form (10-K|10-Q|8-K|20-F|40-F|6-K)(\/A)? between (\d{4}-\d{2}-\d{2}) and (\d{4}-\d{2}-\d{2})\.?$/i.exec(text);
  const company = /^(.{1,150}\s+\(LEI\s+[A-Z0-9]{20}\))\s+is\s+(active|inactive)\s+in\s+([A-Z]{2}(?:-[A-Z0-9]{1,3})?)\.?$/i.exec(text);
  if (cve && Number(cve[2]) <= 10) {
    const record = await lookup.CVE_LOOKUP_CVSS({ cve_id: cve[1] }, context);
    return context.answer({
      claim: text,
      verdict: record.answer.cvss_score === Number(cve[2]) ? 'True' : 'False',
      reasoning: `NVD reports a primary CVSS v3.1 base score of ${record.answer.cvss_score} for ${record.answer.cve_id}.`,
      sources: [`https://nvd.nist.gov/vuln/detail/${record.answer.cve_id}`]
    }, { scope: 'Checks the exact NVD primary CVSS v3.1 score.' }, record.result.sources);
  }
  if (filing) {
    const record = await lookup.REGULATORY_FILING_MONITOR_GENERAL({
      entity: `CIK ${filing[1]} ${filing[2]}${filing[3] ?? ''}`,
      period: `${filing[4]}/${filing[5]}`
    }, context);
    const count = record.answer.filing_count;
    return context.answer({
      claim: text, verdict: count > 0 ? 'True' : 'False',
      reasoning: `The SEC submissions index for ${record.answer.entity} reports ${count} matching filings in the inclusive date range.`,
      sources: [...record.result.sources.map(source => source.source_url), ...record.answer.urls.slice(0, Math.max(0, 5 - record.result.sources.length))]
    }, { scope: 'Checks the exact SEC issuer, form and filing-date range.' }, record.result.sources);
  }
  if (company) {
    const record = await lookup.CORPORATE_REGISTRY_LOOKUP_GENERAL({ company: company[1], jurisdiction: company[3] }, context);
    const status = record.answer.active ? 'active' : 'inactive';
    const sources = record.result.sources;
    return context.answer({ claim: text, verdict: status === company[2].toLowerCase() ? 'True' : 'False',
      reasoning: `GLEIF records ${record.answer.legal_name} (${record.answer.registration_id}) as ${status} in ${record.answer.jurisdiction}.`,
      sources: sources.map(source => source.source_url)
    }, { scope: 'Checks the GLEIF entity status for an exact LEI, current legal name and jurisdiction.' }, sources);
  }
  return context.answer({
    claim: text, verdict: 'Unverified', reasoning: 'Supported claims cover exact NVD CVSS v3.1 scores, dated SEC filings and active or inactive LEI entity status.', sources: []
  }, { scope: 'Unsupported claims receive an Unverified verdict.' }, [], { verified_answer: false });
}

function abstractConclusion(abstract) {
  if (typeof abstract !== 'string' || abstract.length > 40_000) return null;
  const markupSection = /<(?:h[1-6]|b|strong)(?:\s[^>]*)?>\s*(?:study\s+)?conclusions?\s*:?\s*<\/(?:h[1-6]|b|strong)>\s*:?\s*/i.exec(abstract);
  const region = markupSection ? abstract.slice(markupSection.index + markupSection[0].length).split(/<h[1-6]\b/i, 1)[0] : abstract;
  const text = region.replace(/<[^>]*>/g, ' ').replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, ' ')
    .replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim();
  const plainSection = markupSection ? null : /(?:^|[.!?]\s+)(?:STUDY\s+)?CONCLUSIONS?\s*:\s*/i.exec(text);
  const content = plainSection ? text.slice(plainSection.index + plainSection[0].length) : text;
  const sentences = content.match(/(?:[^.!?]|[.!?](?=\S))+[.!?](?=\s|$)/g) ?? [];
  const conclusion = Boolean(markupSection || plainSection);
  const sentence = (conclusion ? sentences[0] : sentences.at(-1))?.trim();
  if (!sentence) return null;
  const words = sentence.split(/\s+/);
  if (words.length < 7) return null;
  return { excerpt: words.length > 18 ? words.slice(0, 18).join(' ') + '…' : sentence,
    section: conclusion ? 'conclusion' : 'abstract_closing' };
}

const pubmedId = /^[1-9]\d{0,9}$/;

async function pubmedAbstracts(phrases, read) {
  const base = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
  const term = phrases.map(phrase => `"${phrase}"[Title/Abstract]`).join(' AND ');
  const search = await read(queryUrl(base + 'esearch.fcgi', {
    db: 'pubmed', retmode: 'json', retmax: 6, sort: 'relevance',
    term: term + ' AND hasabstract AND pubmed pmc open access[filter] NOT "Retracted Publication"[pt]'
  }), { limit: 40_960, timeoutMs: 4000, retryTransient: false });
  const result = search.data?.esearchresult;
  const ids = result?.idlist;
  sourceCheck(!result?.errorlist && (!result?.warninglist || Object.values(result.warninglist).every(list => Array.isArray(list) && !list.length)) &&
    /^\d{1,9}$/.test(result?.count ?? '') && Array.isArray(ids) &&
    ids.length === Math.min(6, Number(result.count)) && new Set(ids).size === ids.length && ids.every(id => typeof id === 'string' && pubmedId.test(id)));
  if (!ids.length) return { rows: [], sources: [search.source] };
  const records = await read(queryUrl(base + 'efetch.fcgi', {
    db: 'pubmed', id: ids.join(','), retmode: 'text', rettype: 'medline'
  }), { format: 'text', limit: 256_000, timeoutMs: 4000, retryTransient: false });
  const rows = new Map();
  for (const record of records.data.trim().split(/\r?\n[ \t]*\r?\n/)) {
    const fields = new Map();
    let values;
    for (const line of record.split(/\r?\n/)) {
      const field = /^([A-Z][A-Z0-9]{1,3}) {0,2}- (.*)$/.exec(line);
      if (field) {
        const [, key, value] = field;
        values = fields.get(key) ?? [];
        values.push(value.trim());
        fields.set(key, values);
      } else {
        sourceCheck(values?.length && /^ {6}\S/.test(line));
        values[values.length - 1] += ' ' + line.trim();
      }
    }
    const pmids = fields.get('PMID');
    const id = pmids?.[0];
    sourceCheck(pmids?.length === 1 && ids.includes(id) && !rows.has(id));
    const pmc = fields.get('PMC')?.[0];
    rows.set(id, /^PMC[1-9]\d+$/.test(pmc ?? '') && !['RIN', 'ROF'].some(key => fields.has(key)) ? {
      id, title: fields.get('TI')?.[0], pubYear: fields.get('DP')?.[0]?.slice(0, 4),
      abstractText: fields.get('AB')?.[0], pubTypeList: { pubType: fields.get('PT') }
    } : null);
  }
  sourceCheck(rows.size === ids.length);
  return { rows: ids.map(id => rows.get(id)).filter(Boolean), sources: [search.source, records.source] };
}

async function research({ question }, { read, answer }) {
  const trial = await trialLookup(question, read);
  if (trial) return answer({ answer: trial.text, source_count: 1, sources: [trial.link], brief: trial.brief }, trial.policy, [trial.source]);
  const topic = inputText(question, 'biomedical research question')
    .replace(/^(?:what (?:does|do) (?:the )?(?:research|studies|evidence) say about|what is known about|summarize evidence on)\s+/i, '')
    .replace(/[?!.]+$/, '').trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\s,'–-]{2,149}$/u.test(topic)) {
    refuse('UNSUPPORTED_RESEARCH_QUERY', 'Use a biomedical topic or ask what the research says about that topic.');
  }
  async function europe(phrases) {
    const query = phrases.map(phrase => `TITLE_ABS:"${phrase}"`).join(' AND ');
    const url = queryUrl('https://www.ebi.ac.uk/europepmc/webservices/rest/search', {
      query: query + ' AND OPEN_ACCESS:Y AND HAS_ABSTRACT:Y AND SRC:MED AND NOT PUB_TYPE:"Retracted Publication" AND NOT PUB_TYPE:"Retraction of Publication"',
      resultType: 'core', pageSize: 6, format: 'json'
    });
    const { data, source } = await read(url, { limit: 512_000, timeoutMs: 6500, retryTransient: true });
    sourceCheck(Array.isArray(data?.resultList?.result));
    return { rows: data.resultList.result.filter(item => item?.source === 'MED' && item.isOpenAccess === 'Y'), sources: [source] };
  }
  let rows, sources, publisher = 'Europe PMC';
  const phrases = topic.split(/\s+(?:for (?:people|patients) with|among|and)\s+/i);
  const canSplit = phrases.length >= 2 && phrases.length <= 4 && phrases.every(phrase => phrase.split(/\s+/).length >= 2);
  const searchedPhrases = canSplit ? phrases : [topic];
  const searchMode = canSplit ? 'all_concepts' : 'exact_phrase';
  try {
    ({ rows, sources } = await europe(searchedPhrases));
  } catch (error) {
    if (error.code !== 'SOURCE_UNAVAILABLE' && !(error.code === 'INVALID_SOURCE_RESULT' && canSplit)) throw error;
    ({ rows, sources } = await pubmedAbstracts(searchedPhrases, read));
    publisher = 'PubMed';
  }
  const studies = new Map();
  for (const item of rows) {
    if (typeof item.id !== 'string' || !pubmedId.test(item.id) ||
        typeof item.title !== 'string' || !item.title.trim() || item.title.length > 500) continue;
    if (searchMode === 'all_concepts') {
      const text = (item.title + ' ' + (item.abstractText ?? '')).replace(/<[^>]*>/g, ' ').toLowerCase().replace(/\s+/g, ' ');
      if (!searchedPhrases.every(phrase => text.includes(phrase.toLowerCase().replace(/\s+/g, ' ')))) continue;
    }
    const types = Array.isArray(item.pubTypeList?.pubType) ? item.pubTypeList.pubType.filter(value => typeof value === 'string') : [];
    if (types.some(type => /\bretract(?:ion|ed)\b/i.test(type))) continue;
    const year = typeof item.pubYear === 'string' && /^(?:18|19|20)\d{2}$/.test(item.pubYear) ? item.pubYear : null;
    const kind = types.find(type => /^(systematic review|meta-analysis|randomized controlled trial|clinical trial|review|observational study)$/i.test(type));
    const conclusion = abstractConclusion(item.abstractText);
    const url = publisher === 'Europe PMC' ? `https://europepmc.org/article/MED/${item.id}` : `https://pubmed.ncbi.nlm.nih.gov/${item.id}/`;
    if (conclusion && !studies.has(url)) studies.set(url, { title: item.title.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim(), ...conclusion, year, kind });
    if (studies.size === 3) break;
  }
  if (!studies.size) refuse('NO_RESEARCH_EVIDENCE', 'No matching open-access PubMed abstract supplied a usable excerpt.');
  return answer({
    answer: [...studies.values()].map(({ title, year, kind, section, excerpt }, index) => {
      const metadata = [year, kind].filter(Boolean).join(', ');
      return `[${index + 1}] ${title}${metadata ? ` (${metadata})` : ''} — ${section === 'conclusion' ? 'conclusion' : 'closing abstract'} excerpt: “${excerpt}”`;
    }).join(' '),
    source_count: studies.size, sources: [...studies.keys()],
    brief: `${publisher} found ${studies.size} open-access ${studies.size === 1 ? 'abstract' : 'abstracts'}.`
  }, { scope: 'Extractive report of matching open-access biomedical abstracts. Excerpts are attributed to individual studies and limited to 18 words.' }, sources,
  { publisher, search_mode: searchMode, studies: [...studies].map(([url, { year, kind, section }]) => ({ url, year, publication_type: kind ?? null, section })) });
}

export const evidenceEndpoints = [
  demandRoute('RESEARCH_QUERY_GENERAL', 'research-query', [3, 3],
    'Answer a biomedical topic with attributed conclusions or closing excerpts from open-access Europe PMC abstracts.',
    [parameter('question', 'Biomedical topic or question, e.g. What does the research say about CRISPR?')],
    { answer: null, source_count: null, sources: null, brief: null }, research),
  demandRoute('FACT_CHECK_GENERAL', 'fact-check', [3, 3],
    'Check exact NVD CVSS v3.1 score claims and dated SEC filing claims against their official records.',
    [parameter('claim', 'Use CVE-2024-3094 has a CVSS v3.1 score of 10, or SEC CIK 320193 filed Form 10-K between 2025-01-01 and 2025-12-31.')],
    { claim: null, verdict: null, reasoning: null, sources: null }, factCheck)
];
