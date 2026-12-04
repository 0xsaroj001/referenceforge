import { calendarDate, queryUrl, refuse, sourceCheck } from './demand-sources.mjs';

export async function trialLookup(question, read) {
  if (typeof question !== 'string' || !/\bNCT\d{8}\b/i.test(question)) return null;
  const prediction = /^Will (?:(.{1,80}?) trial )?(NCT\d{8}) (?:show (?:positive results|efficacy)|succeed|complete phase ([1-4]))\??$/i.exec(question.trim());
  const status = /^(?:What is the status of |Status of )?(NCT\d{8})\??$/i.exec(question.trim());
  if ((!prediction && !status) || question.match(/\bNCT\d{8}\b/gi).length !== 1) {
    refuse('AMBIGUOUS_TRIAL_QUERY', 'Supply one trial ID and ask for its status or prospects.');
  }
  const id = (prediction?.[2] ?? status[1]).toUpperCase();
  let missing = false;
  const { data, source } = await read(queryUrl('https://clinicaltrials.gov/api/v2/studies/' + id, {
    fields: 'NCTId,BriefTitle,OverallStatus,LeadSponsorName,LastUpdatePostDate,HasResults,Phase'
  }), { limit: 16384, onFailure: failure => { missing = failure.http_status === 404; } }).catch(error => {
    if (missing) refuse('TRIAL_NOT_FOUND', 'ClinicalTrials.gov has no study for this identifier.');
    throw error;
  });
  const record = data?.protocolSection, updated = record?.statusModule?.lastUpdatePostDateStruct?.date;
  const sponsor = record?.sponsorCollaboratorsModule?.leadSponsor?.name, state = record?.statusModule?.overallStatus;
  sourceCheck(record?.identificationModule?.nctId === id && typeof sponsor === 'string' && sponsor.length > 0 &&
    /^[A-Z_]{3,40}$/.test(state ?? '') && calendarDate(updated) && typeof data.hasResults === 'boolean');
  const normalize = x => x.toLowerCase().replace(/[.]/g, '').replace(/['’]s$/, '').trim();
  if (prediction?.[1] && normalize(prediction[1]) !== normalize(sponsor)) refuse('TRIAL_SPONSOR_MISMATCH', 'The named sponsor differs from the registry.');
  const brief = id + ' is listed as ' + state.toLowerCase().replaceAll('_',' ') + '.';
  const phase = prediction?.[3];
  const phases = record?.designModule?.phases;
  if (phase && (!Array.isArray(phases) || phases.length !== 1 || phases[0] !== 'PHASE' + phase)) {
    refuse('TRIAL_PHASE_MISMATCH', 'The registry does not identify this as a single study of the requested phase.');
  }
  let prefix = prediction ? 'Uncertain. Registry status alone cannot predict efficacy. ' : '';
  let verdict = prediction ? 'Uncertain' : undefined;
  if (phase) {
    if (state === 'COMPLETED') {
      verdict = 'Likely';
      prefix = 'Likely. The phase ' + phase + ' study is already recorded as completed. ';
    } else {
      prefix = 'Uncertain. The registry has not recorded completion of this phase ' + phase + ' study. ';
    }
  }
  const text = prefix + brief +
    ' Lead sponsor: ' + sponsor + '. Last posted update: ' + updated + '. Summary results ' + (data.hasResults ? 'are posted.' : 'have not been posted.');
  return { verdict, text, brief, source, link: 'https://clinicaltrials.gov/study/' + id,
    policy: { scope: 'Sponsor-reported registration status and availability of posted summary results.' } };
}
