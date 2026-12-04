import {isDeepStrictEqual} from 'node:util';
import {referenceOutcome, TX_INTENT} from '../tools/lib/provider-tx-acceptance.mjs';
import {exactNumberToken} from './exact-number-token.mjs';
import {ANSWER_FIELDS} from './answer-envelope.mjs';
export {TX_INTENT};

const policy = 'native_transaction_two_capture_v4';
const same = (left, right) => typeof left === 'string' && typeof right === 'string' && left.toLowerCase() === right.toLowerCase();
const networks = {base: '0x2105', 'base-sepolia': '0x14a34'};
const quantity = /^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i;

export function checkTransactionEvidence(request, captures, candidateJson) {
  let expected;
  try {
    if (!Object.hasOwn(networks, request?.chain) || !Array.isArray(captures) || captures.length !== 2 ||
        captures.some(row => typeof row.operator !== 'string' || !row.operator.trim()) ||
        captures[0].operator.trim().toLowerCase() === captures[1].operator.trim().toLowerCase()) throw new Error('TWO_DECLARED_SOURCES_REQUIRED');
    const references = captures.map(({capture}) => {
      const result = referenceOutcome(capture, {chain: request.chain, txHash: request.tx_hash});
      const {transaction, receipt, block} = capture;
      if (transaction.chainId !== networks[request.chain]) throw new Error('UNBOUND_TRANSACTION_CHAIN');
      if (!same(receipt.from, transaction.from) || !same(receipt.to, transaction.to)) throw new Error('UNBOUND_RECEIPT_IDENTITIES');
      const index = transaction.transactionIndex;
      if (typeof index !== 'string' || !quantity.test(index) || !same(index, receipt.transactionIndex) ||
          BigInt(index) >= BigInt(block.transactions.length) || !same(block.transactions[Number(BigInt(index))], transaction.hash)) {
        throw new Error('UNBOUND_TRANSACTION_INDEX');
      }
      const position = Number(BigInt(index));
      if (block.transactions.some((hash, offset) => offset !== position && same(hash, transaction.hash))) {
        throw new Error('AMBIGUOUS_TRANSACTION_INDEX');
      }
      if (typeof transaction.value !== 'string' || !quantity.test(transaction.value) ||
          BigInt(result.transferred_wei) > 10n ** 30n) throw new Error('VALUE_OUTSIDE_CANONICAL_RANGE');
      return result;
    });
    if (!isDeepStrictEqual(references[0], references[1])) throw new Error('REFERENCE_DISAGREEMENT');
    expected = references[0];
  } catch (error) {
    return {policy, outcome: 'abstain', refusal: error.message, source_authenticity_verified: false};
  }

  try {
    const {answer, ratio: value} = exactNumberToken(candidateJson, 'value_eth');
    if (Object.keys(answer).length !== ANSWER_FIELDS.length || ANSWER_FIELDS.some(field => !Object.hasOwn(answer, field))) {
      throw new Error('CANONICAL_FIELDS_REQUIRED');
    }
    const {ratio: height} = exactNumberToken(candidateJson, 'block_number');
    for (const field of ['tx_hash', 'from', 'to']) if (!same(answer[field], expected[field])) throw new Error(field.toUpperCase() + '_MISMATCH');
    if (answer.status !== expected.status) throw new Error('STATUS_MISMATCH');
    if (height.n !== BigInt(expected.block_number) * height.d) throw new Error('BLOCK_NUMBER_MISMATCH');
    if (value.n * 10n ** 18n !== BigInt(expected.transferred_wei) * value.d) throw new Error('TRANSFERRED_VALUE_MISMATCH');
  } catch (error) {
    return {policy, outcome: 'reject', reason: error.message, source_authenticity_verified: false};
  }
  return {policy, outcome: 'accept', source_authenticity_verified: false};
}
