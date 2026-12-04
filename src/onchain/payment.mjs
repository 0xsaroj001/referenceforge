import { address, fail, hash, uint } from './input.mjs';
import { decodeErc20Transfer, TRANSFER_TOPIC } from './verify.mjs';

const zeroAddress = '0x' + '0'.repeat(40);

export function checkPayment(provider, expected) {
  const txHash = hash(expected.tx_hash);
  const recipient = address(expected.recipient, 'recipient');
  const payer = expected.payer === undefined ? undefined : address(expected.payer, 'payer');
  const amount = uint(expected.amount_raw, 'amount_raw');
  const token = expected.token === undefined ? null : address(expected.token, 'token');
  if (amount === '0' || recipient === zeroAddress || payer === zeroAddress || payer === recipient || token === zeroAddress) {
    fail('INVALID_PAYMENT_EXPECTATION', 'Use a positive amount and a nonzero recipient. An explicit payer must differ from the recipient.');
  }
  const evidence = provider?.evidence;
  const receipt = evidence?.receipt;
  const sources = evidence?.verification?.sources;
  if (provider?.provider_status !== 'ok' || provider.intent !== 'ONCHAIN_TX_LOOKUP_GENERAL' ||
      provider.tx_hash !== txHash || evidence?.network !== expected.chain || evidence.verified_answer !== true ||
      evidence.verification?.method !== 'two_operator_exact_agreement' || !Array.isArray(sources) || sources.length !== 2 ||
      sources.some(source => typeof source?.operator !== 'string' || !source.operator) || sources[0].operator === sources[1].operator ||
      receipt?.tx_hash !== txHash || receipt.block_hash !== evidence.block?.hash ||
      receipt.block_number !== String(provider.block_number) || !['0', '1'].includes(receipt.status) ||
      !Array.isArray(receipt.logs) || receipt.logs.length > 2048 ||
      provider.status !== (receipt.status === '1' ? 'confirmed' : 'reverted')) {
    return { verdict: 'unverified', reason: 'Transaction, chain or verified receipt evidence is incomplete or inconsistent.' };
  }
  const block = { block_number: provider.block_number, block_hash: receipt.block_hash };
  if (receipt.status === '0') return { verdict: 'reverted', ...block };

  let transfers;
  if (token) {
    transfers = receipt.logs.filter(log => log?.address === token && log.topics?.[0] === TRANSFER_TOPIC).map(decodeErc20Transfer);
    if (transfers.some(event => !event)) return { verdict: 'unverified', reason: 'A transfer log from the requested token has an unsupported encoding.', ...block };
  } else {
    if (receipt.from !== provider.from || receipt.to !== provider.to || evidence.transferred_value_wei !== evidence.transaction?.value_wei) {
      return { verdict: 'unverified', reason: 'Native transfer facts differ from the verified transaction.', ...block };
    }
    transfers = [{ token: null, from: provider.from, to: provider.to, amount_raw: evidence.transferred_value_wei, unit: 'wei' }];
  }
  const matching = transfers.filter(transfer => transfer.to === recipient && transfer.from !== recipient &&
    transfer.from !== zeroAddress && transfer.amount_raw === amount && (payer === undefined || transfer.from === payer));
  if (matching.length !== 1) {
    return { verdict: matching.length ? 'ambiguous' : 'mismatch', matching_transfers: matching.length, ...block };
  }
  return { verdict: 'matched', transfer: matching[0], ...block };
}
