import { Interface, dnsEncode, ensNormalize, namehash } from 'ethers';
import { fail } from './input.mjs';

const universalResolver = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';
const abi = new Interface([
  'function resolve(bytes name, bytes data) view returns (bytes result, address resolver)',
  'function addr(bytes32 node) view returns (address)'
]);
const zeroAddress = /^0x0{40}$/i;

export function prepareEthereumName(input) {
  let name, inner, data;
  try {
    name = ensNormalize(input);
    inner = abi.encodeFunctionData('addr', [namehash(name)]);
    data = abi.encodeFunctionData('resolve', [dnsEncode(name), inner]);
  } catch {
    fail('INVALID_ADDRESS', 'Supply a valid Ethereum .eth name or a 20-byte hex address.');
  }
  return async function resolveAddress(rpc, reference) {
    const [[first], [second]] = await rpc.both([{ method: 'eth_call', params: [{ to: universalResolver, data, gas: '0x7a120' }, reference] }]);
    if (typeof first !== 'string' || typeof second !== 'string' || first.toLowerCase() !== second.toLowerCase()) {
      fail('ENS_SOURCE_DISAGREEMENT', 'The two RPC operators differ on the Ethereum name record.', 503);
    }
    let address, resolver;
    try {
      const [encoded, source] = abi.decodeFunctionResult('resolve', first);
      [address] = abi.decodeFunctionResult('addr', encoded);
      resolver = source;
      if (abi.encodeFunctionResult('addr', [address]) !== encoded.toLowerCase() ||
          abi.encodeFunctionResult('resolve', [encoded, resolver]) !== first.toLowerCase()) throw new Error('noncanonical ABI');
    } catch {
      fail('INVALID_ENS_RESULT', 'The Ethereum resolver returned an invalid address record.', 503);
    }
    if (zeroAddress.test(address) || zeroAddress.test(resolver)) fail('ENS_ADDRESS_UNSET', 'The Ethereum name has no usable ETH address.');
    return { input, name, address: address.toLowerCase(), resolver: resolver.toLowerCase(), universal_resolver: universalResolver, block_hash: reference.blockHash };
  };
}
