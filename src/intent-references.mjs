import { demandRoute, inputText, parameter, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';

const repoPattern = '[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\\.{1,2}#)[A-Za-z0-9_.-]{1,80}';
const patchPattern = new RegExp('^(' + repoPattern + ')#([1-9][0-9]{0,14})@([a-f0-9]{40})$', 'i');
const comparisonPattern = new RegExp('^(' + repoPattern + ')#([1-9][0-9]{0,14})\\.\\.([1-9][0-9]{0,14})$', 'i');
const outcomes = new Set(['success', 'failure', 'cancelled', 'skipped', 'neutral', 'timed_out', 'pending']);

async function workflowRun(repo, id, read) {
  let result;
  try {
    result = await read('https://api.github.com/repos/' + repo + '/actions/runs/' + id, {
      headers: { accept: 'application/vnd.github+json' }, limit: 131072, retryTransient: false
    });
  } catch (error) {
    if (error.code !== 'SOURCE_UNAVAILABLE') throw error;
    return workflowSummary(repo, id, read);
  }
  const { data, source } = result;
  sourceCheck(String(data?.id) === id && data.repository?.full_name?.toLowerCase() === repo.toLowerCase() &&
    /^[a-f0-9]{40}$/.test(data.head_sha) && Number.isSafeInteger(data.workflow_id) && typeof data.name === 'string');
  const conclusion = data.status === 'completed' ? data.conclusion : 'pending';
  if (!outcomes.has(conclusion)) refuse('UNSUPPORTED_CI_CONCLUSION', 'This workflow conclusion is outside the supported canonical values.');
  return { data, source, conclusion, workflow: data.path?.split('@')[0] };
}

async function workflowSummary(repo, id, read) {
  const project = repo.toLowerCase();
  const path = `/${project}/actions/runs/${id}`;
  const { data: html, source } = await read('https://github.com' + path, { format: 'html', limit: 524288 });
  const header = /<page-header\b[\s\S]*?<\/page-header>/.exec(html)?.[0];
  const parent = header && /<span class="PageHeader-parentLink">\s*<a href="([^"<>]+\/actions\/workflows\/([A-Za-z0-9_.-]+\.ya?ml))"[^>]*>[\s\S]*?<span class="PageHeader-parentLink-label">\s*([^<>]{1,160}?)\s*<\/span>/.exec(header);
  const trigger = /Triggered via [^<>\r\n]+\s*<relative-time\b[^>]*\bdatetime="([^"]+)"/.exec(html);
  const commit = trigger && /\bhref="([^"<>]+\/commit\/([a-f0-9]{40}))"/.exec(html.slice(trigger.index, trigger.index + 5500));
  const icon = /<span data-favicon-override="https:\/\/github\.githubassets\.com\/favicons\/favicon-(success|failure)\.svg"><\/span>\s*<page-header\b/.exec(html);
  sourceCheck(html.includes(`"summaryHref":"${path}"`) && parent?.[1] === `/${project}/actions/workflows/${parent[2]}` &&
    commit?.[1] === `/${project}/commit/${commit[2]}` && Number.isFinite(Date.parse(trigger?.[1])) && icon);
  return { data: { head_sha: commit[2], name: parent[3].trim(), created_at: trigger[1] }, source,
    conclusion: icon[1], workflow: '.github/workflows/' + parent[2] };
}

async function patch({ patch }, { read, answer }) {
  const match = patchPattern.exec(inputText(patch, 'public GitHub Actions run and commit'));
  if (!match) refuse('UNSUPPORTED_CI_REFERENCE', 'Use owner/repo#RUN_ID@FULL_COMMIT_SHA.');
  const [, repo, id, sha] = match;
  const { data, source, conclusion } = await workflowRun(repo, id, read);
  if (data.head_sha !== sha.toLowerCase()) refuse('CI_COMMIT_MISMATCH', 'That run does not belong to the supplied commit.');
  return answer({ conclusion, passed: conclusion === 'success', commit: data.head_sha, pipeline: data.name },
    { scope: 'Reports the exact public workflow-run conclusion for the supplied commit.' }, [source], { run_id: id });
}

async function regression({ change }, { read, answer }) {
  const match = comparisonPattern.exec(inputText(change, 'public workflow run comparison'));
  if (!match || match[2] === match[3]) refuse('UNSUPPORTED_CI_REFERENCE', 'Use owner/repo#BASELINE_RUN_ID..CANDIDATE_RUN_ID.');
  const [, repo, base, candidate] = match;
  const [baseline, current] = await Promise.all([workflowRun(repo, base, read), workflowRun(repo, candidate, read)]);
  const sameWorkflow = baseline.data.workflow_id !== undefined && current.data.workflow_id !== undefined
    ? baseline.data.workflow_id === current.data.workflow_id
    : Boolean(baseline.workflow && baseline.workflow === current.workflow);
  if (!sameWorkflow || baseline.data.head_sha === current.data.head_sha ||
      !(Date.parse(baseline.data.created_at) < Date.parse(current.data.created_at)) || baseline.conclusion !== 'success' ||
      !['success', 'failure'].includes(current.conclusion)) {
    refuse('CI_BASELINE_NOT_COMPARABLE', 'Compare a successful baseline with a later complete run of the same workflow on a different commit.');
  }
  const found = current.conclusion === 'failure';
  return answer({ regression_found: found, verdict: found ? 'fail' : 'pass',
    summary: found ? 'The same workflow passed on the baseline and failed on the candidate.' : 'The same workflow passed on both commits.' },
  { scope: 'Workflow-level regression comparison for two exact public runs.' }, [baseline.source, current.source],
  { baseline_run: base, candidate_run: candidate, workflow_id: current.data.workflow_id, workflow_path: current.workflow });
}

const docsRoot = 'https://anjoman.ai/docs/';
const knowledge = [
  [/^(?:what is(?: the)? telegraph(?: protocol)?|who are you)\??$/i, 'introduction', 'network that measures and ranks intelligence',
    'Telegraph is a network for buying and supplying intelligence. It defines tasks as Intents and ranks providers on how well they answer those tasks.',
    'Telegraph ranks intelligence providers by how well they serve each Intent.'],
  [/^what is anjoman\??$/i, 'introduction', 'competitive intelligence market',
    'Anjoman is the interface for using Telegraph. People can ask questions there, and developers can connect via an API or MCP and explore providers and rankings.',
    'Anjoman is the interface for accessing intelligence from Telegraph.'],
  [/^(?:what can (?:you|telegraph) do|how can i use (?:you|telegraph))\??$/i, 'protocol/how-it-works', 'A plain-language question is classified into an Intent',
    'Send Telegraph a question or a typed request. It identifies the Intent, validates the input, and routes the request to a provider. The answer follows the response format for that Intent.',
    'Telegraph routes requests to providers and returns an Intent-specific answer.'],
  [/^(?:how (?:do|can) i |how to )(?:(?:register|become) (?:as )?(?:a |my )?(?:telegraph )?(?:miner|provider)|sign up as (?:a )?(?:telegraph )?(?:miner|provider))(?:(?: on| for) telegraph)?\??$/i,
    'miners/miner-registration', 'activation_status',
    'Open Anjoman Earn and connect your wallet. Supply your API descriptor YAML, validate and test the endpoints, then sign the registration transaction. Use the registration ID to check whether the node has activated the miner.',
    'Use Anjoman Earn to validate your YAML and register a miner.'],
  [/^(?:what (?:is|are) (?:a |an )?)?intent(?:s)?(?: in telegraph)?\??$/i, 'using/intents', 'prefix',
    'An Intent names a specific supported capability and its request contract. Miners register concrete Intents. Prefixes group related capabilities and carry their scoring implementation.',
    'Intents name concrete capabilities and their contracts.'],
  [/^(?:how (?:do i|to) )?update (?:my |a )?miner(?: registration)?\??$/i, 'miners/miner-registration', 'updateMiner',
    'Update the stable hosted YAML and verify its hash. The current owner calls updateMiner using the old registration ID and the new descriptor details. The node then indexes a new registration ID.',
    'The current miner owner updates the descriptor with updateMiner.'],
  [/^(?:how (?:do i|to) )?map (?:a |an )?intent(?: output)?\??$/i, 'miners/yaml-config', 'intent_mapping',
    'Declare the concrete Intent and its endpoint, then use intent_mapping to identify the output fields by path and unit. Check the mappings against the current response schema.',
    'Declare each Intent’s output paths and units in intent_mapping.'],
  [/^(?:how (?:do i|to) )?validate (?:a |my )?(?:miner )?yaml\??$/i, 'miners/validation-api', 'sandbox',
    'Use the Earn interface to check the YAML and sandbox the endpoint. Confirm response statuses and test real supported inputs because reachability by itself says little about answer quality.',
    'Validate the miner YAML in the Anjoman Earn interface.']
];

async function officialDocs({ question }, { read, answer }) {
  const input = inputText(question, 'Telegraph question').replace(/\s+/g, ' ');
  const row = knowledge.find(([pattern]) => pattern.test(input));
  if (!row) refuse('UNSUPPORTED_DOC_QUESTION', 'Ask about Telegraph, Anjoman, Intents, miner registration, output mapping or YAML validation.');
  const [, path, marker, reply, brief] = row;
  const url = docsRoot + path;
  const { data, source } = await read(url, { format: 'html', limit: 1_048_576 });
  sourceCheck(data.includes(marker));
  return answer({ answer: reply, knowledge_topic: 'telegraph', sources: [url], brief },
    { scope: 'Documented Telegraph and miner onboarding questions with a current first-party source check.' }, [source]);
}

async function synthesis({ question }, { read, answer }) {
  const match = /^Evidence map:\s+([\p{L}\p{N}][\p{L}\p{N} -]{4,100})$/iu.exec(inputText(question, 'topic'));
  if (!match) refuse('UNSUPPORTED_SYNTHESIS_TOPIC', 'Use Evidence map: followed by an exact PubMed topic phrase.');
  const term = '"' + match[1] + '"[Title/Abstract]';
  const types = [['Systematic Review', 'systematic reviews'], ['Randomized Controlled Trial', 'randomized trials']];
  let publisher = 'PubMed', reports = [];
  try {
    for (const [publication, label] of types) {
      const { data, source } = await read(queryUrl('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi', {
        db: 'pubmed', term: term + ' AND "' + publication + '"[pt] NOT "Retracted Publication"[pt]', retmode: 'json', retmax: 3
      }), { limit: 40960 });
      const result = data?.esearchresult;
      sourceCheck(!result?.errorlist && /^\d{1,8}$/.test(result?.count) && Array.isArray(result?.idlist) &&
        result.idlist.length === Math.min(3, Number(result.count)) && result.idlist.every(id => /^[1-9]\d{0,9}$/.test(id)));
      reports.push({ label, count: Number(result.count), ids: result.idlist, source });
    }
  } catch (error) {
    if (error.code !== 'SOURCE_UNAVAILABLE') throw error;
    publisher = 'Europe PMC';
    reports = await Promise.all(types.map(async ([publication, label]) => {
      const { data, source } = await read(queryUrl('https://www.ebi.ac.uk/europepmc/webservices/rest/search', {
        query: `SRC:MED AND TITLE_ABS:"${match[1]}" AND PUB_TYPE:"${publication}" AND NOT PUB_TYPE:"Retracted Publication"`,
        format: 'json', resultType: 'idlist', pageSize: 3
      }), { limit: 32768 });
      const rows = data?.resultList?.result;
      sourceCheck(Number.isSafeInteger(data?.hitCount) && data.hitCount >= 0 && Array.isArray(rows) &&
        rows.length === Math.min(3, data.hitCount) && rows.every(row => row.source === 'MED' && /^[1-9]\d{0,9}$/.test(row.id)));
      return { label, count: data.hitCount, ids: rows.map(row => row.id), source };
    }));
  }
  const urls = [...new Set(reports.flatMap(report => report.ids))].map(id => 'https://pubmed.ncbi.nlm.nih.gov/' + id + '/');
  if (!urls.length) refuse('NO_PUBLISHED_EVIDENCE', 'No indexed systematic reviews or randomized trials match the exact phrase.');
  const summary = reports.map(report => report.count + ' ' + report.label).join(' and ');
  return answer({ answer: `For "${match[1]}", ${publisher} indexes ${summary}. The cited records sample the two study-design groups.`,
    source_count: urls.length, sources: urls, brief: (`${publisher} indexes ${summary}.`).slice(0, 80) },
  { scope: 'Evidence map of PubMed-indexed records by topic phrase and publication type, using counts from the named source.' }, reports.map(report => report.source));
}

const phrasebook = {
  es: {
    'order shipped': 'Pedido enviado',
    'order delivered': 'Pedido entregado',
    'payment received': 'Pago recibido',
    'payment pending': 'Pago pendiente',
    'invoice paid': 'Factura pagada'
  },
  fr: {
    'order shipped': 'Commande expédiée',
    'order delivered': 'Commande livrée',
    'payment received': 'Paiement reçu',
    'payment pending': 'Paiement en attente',
    'invoice paid': 'Facture payée'
  }
};

function language(value) {
  const key = inputText(value, 'target language').toLowerCase();
  const code = { es: 'es', spanish: 'es', 'es-es': 'es', 'es-mx': 'es',
    fr: 'fr', french: 'fr', 'fr-fr': 'fr', 'fr-ca': 'fr' }[key];
  if (!['es', 'fr'].includes(code)) refuse('UNSUPPORTED_TARGET_LANGUAGE', 'Use Spanish (es) or French (fr).');
  return code;
}

function translate({ text, target_language }, { answer }) {
  const code = language(target_language);
  const key = inputText(text, 'English transaction status').toLowerCase().replace(/\.$/, '');
  if (!Object.hasOwn(phrasebook[code], key)) refuse('UNSUPPORTED_TRANSLATION_PHRASE', 'Use one of the documented order, payment or invoice status phrases.');
  const translation = phrasebook[code][key];
  return answer({ translation, target_language: code, source_language: 'en', brief: translation },
    { scope: 'English to Spanish or French translation of a documented transaction status phrase.' }, []);
}

const templates = {
  es: { shipped: 'Se ha enviado el pedido ', delivered: 'Se ha entregado el pedido ', paid: 'Se ha pagado la factura ' },
  fr: { shipped: 'La commande a été expédiée. Référence ', delivered: 'La commande a été livrée. Référence ', paid: 'La facture a été payée. Référence ' }
};

function localizedNotice({ prompt, target }, { answer }) {
  const code = language(target);
  const request = inputText(prompt, 'status and transaction reference');
  const pair = /^(shipped|delivered|paid)\|([A-Z0-9-]{1,24})$/i.exec(request);
  const order = /^(?:the )?order ([A-Z0-9-]{1,24}) (?:has been|was|is) (shipped|delivered)\.?$/i.exec(request);
  const invoice = /^(?:the )?invoice ([A-Z0-9-]{1,24}) (?:has been|was|is) paid\.?$/i.exec(request);
  const [, action, reference] = pair ?? (order && [null, order[2], order[1]]) ?? (invoice && [null, 'paid', invoice[1]]) ?? [];
  if (!action) refuse('UNSUPPORTED_NOTICE', 'Supply a shipped or delivered order, or a paid invoice, with its exact reference.');
  const text = templates[code][action.toLowerCase()] + reference + '.';
  return answer({ text, target: code, brief: text }, { scope: 'Generate one localized transaction status notice using the supplied reference.' }, []);
}

export const referenceEndpoints = [
  demandRoute('CODE_PATCH_VERIFY_GENERAL', 'public-ci-patch', [4, 4], 'Verify a public GitHub Actions run and its exact commit.',
    [parameter('patch', 'owner/repo#RUN_ID@FULL_COMMIT_SHA')], { conclusion: null, passed: null, commit: null, pipeline: null }, patch),
  demandRoute('REGRESSION_VERIFY_GENERAL', 'public-ci-regression', [4, 4], 'Compare a baseline and candidate run of the same public GitHub Actions workflow.',
    [parameter('change', 'owner/repo#BASELINE_RUN_ID..CANDIDATE_RUN_ID')], { regression_found: null, verdict: null, summary: null }, regression, ['failing_tests']),
  demandRoute('TELEGRAPH_KNOWLEDGE_GENERAL', 'telegraph-docs-answer', [3, 3], 'Answer common Telegraph questions on updating miners, Intents, mapping outputs and YAML validation.',
    [parameter('question', 'For example: How do I update my miner?')], { answer: null, knowledge_topic: null, sources: null, brief: null }, officialDocs),
  demandRoute('RESEARCH_SYNTHESIS_GENERAL', 'pubmed-evidence-map', [3, 3], 'Compare PubMed study-design coverage for an exact phrase.',
    [parameter('question', 'Evidence map: knee osteoarthritis')], { answer: null, source_count: null, sources: null, brief: null }, synthesis),
  demandRoute('LANGUAGE_TRANSLATION_GENERAL', 'translate-transaction-status', [3, 3],
    'Translate order shipped, order delivered, payment received, payment pending or invoice paid from English.',
    [parameter('text', 'Use a supported English status phrase.'), parameter('target_language', 'Use es or fr.')],
    { translation: null, target_language: null, source_language: null, brief: null }, translate),
  demandRoute('LANGUAGE_GENERATION_GENERAL', 'localized-transaction-notice', [3, 3], 'Generate a localized payment or order notice with a reference ID.',
    [parameter('prompt', 'shipped|ORDER-ID, delivered|ORDER-ID or paid|INVOICE-ID'), parameter('target', 'Use es or fr.')],
    { text: null, target: null, brief: null }, localizedNotice)
];
