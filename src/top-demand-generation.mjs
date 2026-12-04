import { demandRoute, parameter, refuse } from './demand-sources.mjs';
import { abortable } from './onchain/rpc.mjs';
import { factCheck } from './top-demand-evidence.mjs';

export const HOSTED_MODEL = '@cf/qwen/qwen3.8-27b';
const verdicts = ['Likely', 'Unlikely', 'Uncertain'];
const predictionFormat = { type: 'json_schema', json_schema: { name: 'prediction', strict: true, schema: {
  type: 'object',
  properties: { reason: { type: 'string' }, verdict: { type: 'string', enum: verdicts } },
  required: ['reason', 'verdict'], additionalProperties: false
} } };

export async function runWorkersModel(ai, messages, { maxTokens, responseFormat }) {
  if (typeof ai?.run !== 'function') refuse('MODEL_UNAVAILABLE', 'The candidate requires a configured model binding.', 503);
  const completion = await ai.run(HOSTED_MODEL, {
    messages, max_completion_tokens: maxTokens, temperature: 0.2, stream: false, reasoning_effort: 'low', store: false,
    ...(responseFormat ? { response_format: responseFormat } : {})
  });
  const choice = completion?.choices?.[0];
  return { text: choice?.message?.content, finish: choice?.finish_reason, model: completion?.model ?? HOSTED_MODEL };
}

function brief(text) {
  const line = text.trim().replace(/^(?:#{1,6}\s+|[-*]\s+)/, '').replace(/[\x00-\x1f\x7f\s]+/g, ' ');
  const sentence = /^.+?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
  const characters = Array.from(sentence);
  if (characters.length <= 80) return sentence;
  return characters.slice(0, 79).join('').replace(/\s+\S*$/, '').trimEnd() + '…';
}

function generationText(value, label) {
  if (typeof value !== 'string' || !value.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
    refuse('INVALID_PARAMETER', `Supply a nonempty ${label}.`);
  }
  return value.trim();
}

async function generate(runModel, system, user, maxTokens, responseFormat) {
  const deadline = AbortSignal.timeout(10_000);
  let result;
  try {
    result = await abortable(runModel([{ role: 'system', content: system }, { role: 'user', content: user }], { maxTokens, responseFormat }), deadline);
  } catch {
    refuse('MODEL_UNAVAILABLE', 'The configured inference service could not complete this request within its serving budget.', 503);
  }
  const text = typeof result?.text === 'string' ? result.text.trim() : '';
  if (!text || text.length > 4096 || /<\/?(?:think|analysis)\b|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/i.test(text) || result.finish !== 'stop') {
    refuse('MODEL_OUTPUT_INCOMPLETE', 'The model did not return a complete answer within the output bounds.', 502);
  }
  return { text, model: result.model };
}

async function chat({ message }, context) {
  const { answer, runModel } = context;
  const question = generationText(message, 'chat message');
  const explicitFact = /^Fact check:\s*(.+)$/i.exec(question);
  if (explicitFact) {
    const record = await factCheck({ claim: explicitFact[1] }, context);
    const { verdict, reasoning, sources } = record.answer;
    const reply = `${verdict}. ${reasoning}${sources.length ? '\nSources: ' + sources.join(', ') : ''}`;
    return answer({ reply, brief: brief(`${verdict}. ${reasoning}`) },
      { scope: 'Explicit fact-check chat backed by the separate reference route.' }, record.result.sources,
      { verified_answer: record.result.verified_answer, mode: 'fact_check', verdict });
  }
  const prediction = /^will\b/i.test(question);
  const system = 'Answer the user directly and concisely. Follow requested structure and language. Add a short qualification when uncertainty affects the answer. Cite only sources the user supplied and never claim live access or completed actions. ' +
    (prediction ? 'Give one brief reason and choose Likely for yes, Unlikely for no, or Uncertain if the evidence is insufficient.' : 'Use at most two short paragraphs.');
  const { text, model } = await generate(runModel, system, question, 320, prediction ? predictionFormat : undefined);
  let reply = text, verdict;
  if (prediction) {
    let result;
    try { result = JSON.parse(text); } catch {}
    if (!result || Object.keys(result).length !== 2 || !verdicts.includes(result.verdict) || typeof result.reason !== 'string' ||
        !result.reason.trim() || result.reason.length > 600 || /<\/?(?:analysis|think)\b/i.test(result.reason)) {
      refuse('MODEL_VERDICT_MISSING', 'The model did not provide the required prediction verdict.', 502);
    }
    verdict = result.verdict;
    reply = `${verdict}. ${result.reason.trim()}`;
  }
  return answer({
    reply, ...(prediction ? { verdict } : {}), brief: brief(reply)
  }, { scope: 'Single-message inference from the configured model.' }, [], { model, verified_answer: false });
}

async function writing({ prompt }, { answer, runModel }) {
  const request = generationText(prompt, 'writing prompt');
  const { text, model } = await generate(runModel,
    'Write only the requested text without a preamble or commentary. Follow the requested format and length. Keep output under 160 words. Omit dates, locations, prices and eligibility details unless the prompt supplies them.',
    request, 320);
  return answer({ text, brief: brief(text) }, { scope: 'Generated short-form text from the configured model.' }, [], { model, verified_answer: false });
}

export const generationEndpoints = [
  {
    ...demandRoute('CHAT_COMPLETION_GENERAL', 'chat-completion', [3, 3],
      'Answer one bounded message using the configured model. For a Will question, return a leading prediction verdict.',
      [parameter('message', 'A single short question or message.')],
      { reply: null, verdict: null, brief: null }, chat),
    conditional: ['verdict']
  },
  demandRoute('TEXT_GENERATION_GENERAL', 'text-generation', [3, 3],
    'Generate short-form text from a bounded prompt using the configured model.',
    [parameter('prompt', 'A short writing instruction.')], { text: null, brief: null }, writing, ['title'])
];
