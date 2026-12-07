import { trialLookup } from './trial-lookup.mjs';
import { demandRoute, httpsLink, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';

function requireResults(rows) {
  if (!rows.length) refuse('NO_MATCHING_SOURCE_RECORDS', 'No records matched within this source and scope.', 422);
  return rows;
}

const title = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 500;
function unique(rows, key) {
  const seen = new Set();
  return rows.filter(row => {
    if (seen.has(row[key])) return false;
    seen.add(row[key]);
    return true;
  });
}
const day = 86_400_000;

function wikipediaResult(page) {
  if (!title(page?.title) || typeof page.key !== 'string' || !page.key || page.key.length > 300 ||
      /[\x00-\x1f\x7f]/.test(page.key)) return null;
  const snippet = [page.description, page.excerpt].find(value => typeof value === 'string' && value.length <= 2000 && value.trim());
  const clean = typeof snippet === 'string' ? snippet.replace(/<[^>]*>/g, ' ').replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi, decodeEntity)
    .replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim() : '';
  return { key: page.key, title: page.title.trim(), summary: clean.length <= 220 ? clean : clean.slice(0, 217) + '…',
    url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(page.key) };
}

const crossrefWorks = 'https://api.crossref.org/works';
const doiPattern = /^10\.\d{4,9}\/[^\s\x00-\x1f\x7f]+$/i;
const doiLink = doi => 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');

function academicPaper(work) {
  if (!Array.isArray(work?.title) || !title(work.title[0]) ||
      typeof work.DOI !== 'string' || work.DOI.length > 255 || !doiPattern.test(work.DOI)) return null;
  const year = work.published?.['date-parts']?.[0]?.[0];
  const journal = work['container-title']?.[0];
  return {
    title: work.title[0].replace(/\s+/g, ' ').trim(), doi: work.DOI, key: work.DOI.toLowerCase(),
    year: Number.isInteger(year) && year >= 1600 && year <= 2200 ? year : null,
    journal: title(journal) ? journal.replace(/\s+/g, ' ').trim() : null
  };
}

function academicAnswer(answer, papers, total, brief, coverage, source, evidence) {
  return answer({
    answer: papers.map((paper, index) => {
      const citation = [paper.credit, paper.journal, paper.year, doiLink(paper.doi)].filter(Boolean).join(', ');
      return `${index + 1}. ${paper.title} (${citation})`;
    }).join('\n'),
    paper_titles: papers.map(paper => paper.title), dois: papers.map(paper => paper.doi), total_matches: total, brief
  }, { coverage }, [source], evidence);
}

function academicBrief(paper) {
  const label = paper.title.replace(/[.!?]+$/, '');
  const brief = `The top match is “${label}”.`;
  if (label && brief.length <= 80) return brief;
  const doiBrief = `The first paper has DOI ${paper.doi}.`;
  return doiBrief.length <= 80 ? doiBrief : 'The results list the matching papers and their DOI links.';
}

const citationWords = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const citationTitle = value => citationWords(value.replace(/^letters? to the editor:\s*/i, '')).join(' ');

function namedCredit(rawAuthors, requested) {
  if (!Array.isArray(rawAuthors)) return null;
  const parts = requested.split(',').map(part => part.trim());
  const wanted = citationWords(parts.length === 2 ? parts[1] + ' ' + parts[0] : requested);
  if (!wanted.length) return null;
  for (const author of rawAuthors) {
    if (typeof author?.family !== 'string' || !author.family.trim() || author.family.length > 120) continue;
    const family = citationWords(author.family);
    if (!family.length || wanted.slice(-family.length).join(' ') !== family.join(' ')) continue;
    const given = typeof author.given === 'string' && author.given.length <= 120 ? author.given.trim() : '';
    const initials = wanted.slice(0, -family.length), published = citationWords(given);
    if (initials.every((word, i) => word === published[i] || word.length === 1 && word === published[i]?.[0])) {
      return [given, author.family.trim()].filter(Boolean).join(' ');
    }
  }
  return null;
}

function academicScope(query) {
  const citation = /^(?:(?<prefix>(?:(?:please\s+)?(?:find|look up|show me)\s+(?:the\s+)?)?(?:paper|article|title:)(?:\s+titled)?\s+))?[“"](?<title>[^”"]{1,500})[”"](?:\s+by\s+(?<author>[^()]{1,150}?))?(?:\s+\((?<year>(?:18|19|20)\d{2})\))?\.?$/iu.exec(query)?.groups;
  if (citation && citationTitle(citation.title)) {
    return { title: citation.title, literal: !citation.prefix && !citation.year && !citation.author, author: citation.author, year: citation.year };
  }
  const credited = /^(?:(?:please\s+)?(?:find|show me|search for)\s+)?(?:papers|articles|studies)\s+by\s+(.{1,150}?)(?:\s+(?:on|about)\s+(.+))?$/iu.exec(query);
  if (credited && citationWords(credited[1]).length) return { author: credited[1], topic: credited[2] };
  return null;
}

async function scopedAcademic(scope, { read, answer }) {
  const query = { rows: 16, select: 'DOI,title,author,published,container-title,type', filter: 'type:journal-article' };
  if (scope.title) query['query.title'] = scope.title;
  if (scope.author) query['query.author'] = scope.author;
  if (scope.topic) query['query.bibliographic'] = scope.topic;
  if (scope.year) query.filter += `,from-pub-date:${scope.year}-01-01,until-pub-date:${scope.year}-12-31`;
  const { data, source } = await read(queryUrl(crossrefWorks, query), { limit: 512_000 });
  const items = data?.message?.items;
  sourceCheck(data?.status === 'ok' && Array.isArray(items) && items.length <= query.rows);
  const requestedTitle = scope.title && citationTitle(scope.title);
  const verified = unique(items.flatMap(item => {
    const paper = academicPaper(item);
    if (!paper || item.type !== 'journal-article' || (requestedTitle && citationTitle(paper.title) !== requestedTitle) ||
        (scope.year && Number(scope.year) !== paper.year)) return [];
    if (scope.literal && paper.title.normalize('NFC').toLowerCase() !== scope.title.trim().normalize('NFC').toLowerCase()) return [];
    const credit = scope.author ? namedCredit(item.author, scope.author) : undefined;
    if (scope.author && !credit) return [];
    return [{ ...paper, credit }];
  }), 'key');
  if (scope.title && scope.author) verified.sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity));
  const papers = requireResults(verified.slice(0, 5));
  return academicAnswer(answer, papers, verified.length, academicBrief(papers[0]),
    'The count covers verified titles or author credits within the retrieved Crossref candidates.', source,
    { candidates_examined: items.length, total_matches_scope: 'verified_candidates' });
}

async function readAcademicDoi(doi, read) {
  let status;
  const { data, source } = await read(crossrefWorks + '/' + encodeURIComponent(doi), {
    limit: 512_000, onFailure: failure => { status = failure.http_status; }
  }).catch(error => {
    if (status === 404) refuse('NO_MATCHING_SOURCE_RECORDS', 'Crossref did not return a work for this DOI.');
    throw error;
  });
  const paper = academicPaper(data?.message);
  sourceCheck(data?.status === 'ok' && data['message-type'] === 'work' && paper?.key === doi.toLowerCase());
  return { paper, source };
}

async function exactAcademicDoi(doi, { read, answer }) {
  const { paper, source } = await readAcademicDoi(doi, read);
  return academicAnswer(answer, [paper], 1, 'Crossref resolved the requested DOI.',
    'The bibliographic record deposited with Crossref for the requested DOI.', source);
}

export async function academicTitleReply(message, { read, answer }) {
  const question = /^(?:what(?: is|['’]s) the title (?:of|for)(?: the (?:paper|article) with)?|which (?:paper|article) has)\s+(?:doi(?:\s*:\s*|\s+)|https:\/\/doi\.org\/)?(10\.\d{4,9}\/[a-z0-9._;()/:+-]+)\??$/iu.exec(message);
  if (!question) return null;
  const { paper, source } = await readAcademicDoi(question[1], read);
  const sentence = `The title is “${paper.title}”.`;
  const brief = Array.from(sentence).length <= 80 ? sentence
    : `The title begins “${Array.from(paper.title).slice(0, 59).join('').trimEnd()}…”.`;
  return answer({ reply: sentence + ' ' + doiLink(paper.doi), brief },
    { scope: 'Exact title from the Crossref bibliographic record for the requested DOI.' }, [source], { doi: paper.doi });
}

async function academic({ query }, ctx) {
  const text = inputText(query, 'bibliographic query');
  const doi = /^(?:doi:\s*|https:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i.exec(text)?.[1];
  if (doi && doi.length <= 255 && doiPattern.test(doi)) return exactAcademicDoi(doi, ctx);
  const scope = academicScope(text);
  if (scope) return scopedAcademic(scope, ctx);
  const terms = text.replace(/^(?:(?:please\s+)?(?:find|show me|search for)\s+)?(?:research\s+)?(?:papers|studies|articles)\s+(?:on|about)\s+/i, '');
  const { data, source } = await ctx.read(queryUrl(crossrefWorks, {
    'query.bibliographic': terms, rows: 8, select: 'DOI,title', filter: 'type:journal-article'
  }), { timeoutMs: 16_000 }); // Crossref took 4.7 to 9.2 s on 2026-12-07; the 8 s default failed searches.
  const matches = data?.message?.['total-results'];
  sourceCheck(data?.status === 'ok' && Array.isArray(data.message.items) &&
    Number.isSafeInteger(matches) && matches >= 0 && matches <= 100_000_000);
  const papers = requireResults(unique(data.message.items.map(academicPaper).filter(Boolean), 'key').slice(0, 5));
  return academicAnswer(ctx.answer, papers, matches, academicBrief(papers[0]),
    'Crossref journal metadata in its relevance order; full text and findings are outside this lookup.', source);
}

async function web({ query }, { read, answer }) {
  const trial = await trialLookup(query, read);
  if (trial) return answer({ answer: trial.text, sources: [trial.link], brief: trial.brief }, trial.policy, [trial.source]);
  const { data, source } = await read(queryUrl('https://en.wikipedia.org/w/rest.php/v1/search/page', {
    q: inputText(query, 'Wikipedia search query'), limit: 5
  }));
  sourceCheck(Array.isArray(data?.pages));
  const items = requireResults(unique(data.pages.map(wikipediaResult).filter(Boolean), 'key').slice(0, 5));
  const best = items[0];
  const label = best.title.length <= 51 ? best.title : best.title.slice(0, 48) + '…';
  return answer({
    answer: items.map((page, index) => `${index + 1}. ${page.title}${page.summary ? ' — ' + page.summary : ''}`).join('\n'),
    sources: items.map(page => page.url),
    brief: `Top Wikipedia match: ${label.replace(/[.!?]+$/, '')}.`
  }, { coverage: 'English Wikipedia reference discovery. Each description or excerpt comes from the corresponding search result.' }, [source]);
}

async function news({ query }, { read, answer, now }) {
  const end = now(), start = end - 7 * day;
  const { data, source } = await read(queryUrl('https://hn.algolia.com/api/v1/search_by_date', {
    query: inputText(query, 'technology news topic'), tags: 'story',
    numericFilters: 'created_at_i>=' + Math.floor(start / 1000), hitsPerPage: 20
  }));
  sourceCheck(Array.isArray(data?.hits));
  const items = requireResults(unique(data.hits.flatMap(row => {
    const url = httpsLink(row?.url), time = row?.created_at_i;
    if (!url || !title(row.title) || !Array.isArray(row._tags) || !row._tags.includes('story') || !Number.isSafeInteger(time) ||
      time * 1000 < start || time * 1000 > end || /^(?:ask|show) hn:/i.test(row.title) ||
      new URL(url).hostname === 'news.ycombinator.com') return [];
    return [{ title: row.title, url, time }];
  }).sort((a, b) => b.time - a.time), 'url').slice(0, 5));
  return answer({
    answer: items.map(row => `${new Date(row.time * 1000).toISOString().slice(0, 10)} — ${row.title}`).join('\n'),
    result_count: items.length, sources: items.map(row => row.url),
    brief: `Found ${items.length} recent external links indexed by Hacker News.`
  }, { coverage: 'Technology coverage indexed by Hacker News in the last seven days; date is HN submission time.' }, [source]);
}

function decodeEntity(match, entity) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  entity = entity.toLowerCase();
  if (Object.hasOwn(named, entity)) return named[entity];
  const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
}

function feedField(item, name) {
  const value = new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>').exec(item)?.[1]?.trim();
  if (!value) return null;
  if (value.startsWith('<![CDATA[') && value.endsWith(']]>')) return value.slice(9, -3);
  if (value.includes('<')) return null;
  return value.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi, decodeEntity);
}

async function headlines({ topic }, { read, answer, now }) {
  const requested = inputText(topic, 'headline desk').toLowerCase();
  if (!['nasa', 'space', 'nasa newsroom'].includes(requested)) refuse('UNSUPPORTED_TOPIC', 'Use NASA, space or NASA newsroom.');
  const end = now(), start = end - 30 * day;
  const { data, source } = await read('https://www.nasa.gov/feed/', { format: 'rss', limit: 1_048_576 });
  sourceCheck(/<rss\b/.test(data) && /<\/channel>\s*<\/rss>\s*$/.test(data));
  const items = requireResults(unique([...data.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const label = feedField(item, 'title'), link = httpsLink(feedField(item, 'link')), time = Date.parse(feedField(item, 'pubDate'));
    if (!link || new URL(link).hostname !== 'www.nasa.gov' || !title(label) || !Number.isFinite(time) || time < start || time > end) return [];
    return [{ title: label, url: link, time }];
  }).sort((a, b) => b.time - a.time), 'url').slice(0, 5));
  return answer({
    topic: 'NASA newsroom', headlines: items.map(row => row.title), urls: items.map(row => row.url),
    window: new Date(start).toISOString() + '/' + new Date(end).toISOString(), top_headline: items[0].title
  }, { coverage: 'NASA official Recently Published feed, latest items published within 30 days.' }, [source]);
}

export const discoveryEndpoints = [
  demandRoute('ACADEMIC_SEARCH_GENERAL', 'academic-search', [3, 3],
    'Scholarly discovery in Crossref journal articles, with relevance-ordered titles and DOIs.',
    [parameter('query', 'Bibliographic topic, title or author terms.')],
    { answer: null, paper_titles: null, dois: null, total_matches: null, brief: null }, academic),
  demandRoute('WEB_SEARCH_GENERAL', 'web-search', [3, 3],
    'Search English Wikipedia for relevant reference pages and links. Scope is Wikipedia.',
    [parameter('query', 'English Wikipedia reference search terms.')], { answer: null, sources: null, brief: null }, web),
  demandRoute('NEWS_SEARCH_GENERAL', 'news-search', [3, 3],
    'Find recent external technology links indexed by Hacker News within seven days.',
    [parameter('query', 'Technology news topic, organization or event.')],
    { answer: null, result_count: null, sources: null, brief: null }, news),
  demandRoute('NEWS_HEADLINES_GENERAL', 'news-headlines', [2, 2],
    'Read the newest official NASA newsroom headlines from the last 30 days.',
    [parameter('topic', 'Use NASA, space, or NASA newsroom.')],
    { topic: null, headlines: null, urls: null, window: null, top_headline: null }, headlines)
];
