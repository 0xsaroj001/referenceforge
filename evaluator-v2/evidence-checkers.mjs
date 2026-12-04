import {checkTransactionEvidence, TX_INTENT} from './transaction-evidence.mjs';
import {checkUnemploymentEvidence, UNEMPLOYMENT_INTENT} from './unemployment-evidence.mjs';
import {checkExactWalletSnapshot, WALLET_INTENT} from './wallet-evidence.mjs';
import {checkWeatherAnswerWithGridEvidence} from './weather-evidence.mjs';
import {checkMaterialEvidence, MATERIAL_INTENTS} from './material-evidence.mjs';

const checks = {
  [UNEMPLOYMENT_INTENT]: ({request, evidence, candidate}) =>
    checkUnemploymentEvidence(JSON.stringify(request), JSON.stringify(evidence), candidate),
  [WALLET_INTENT]: ({request, evidence, candidate}) => checkExactWalletSnapshot(request, evidence, candidate),
  WEATHER_CHECK_TEMPERATURE: ({request, evidence, candidate}) =>
    checkWeatherAnswerWithGridEvidence(request, evidence, candidate),
  [TX_INTENT]: ({request, evidence, candidate}) => checkTransactionEvidence(request, evidence, candidate),
  ...Object.fromEntries(MATERIAL_INTENTS.map(intent => [intent, ({request, evidence, candidate}) =>
    checkMaterialEvidence(intent, request, evidence, candidate)])),
};

export const EVIDENCE_INTENTS = Object.freeze(Object.keys(checks).sort());

export function evaluateEvidence(intent, input) {
  if (!Object.hasOwn(checks, intent)) throw new Error('Unsupported Intent');
  return checks[intent](input);
}
