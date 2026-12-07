import { canonicalDecimal, decimal, formatRatio } from './decimal.mjs';
import { demandRoute, inputText, parameter, refuse, sourceCheck } from './demand-sources.mjs';
import { address, ETHEREUM_MAINNET as ethereum, ETHEREUM_USDT, USDC_CONTRACTS } from './onchain/input.mjs';
import { createRpcSession } from './onchain/rpc.mjs';
import { quantity } from './onchain/verify.mjs';
import { corroboratedUsdQuote } from './intent-market.mjs';

const beaconOrigins = ['https://lodestar-mainnet.chainsafe.io', 'https://ethereum-beacon-api.publicnode.com'];
const ethereumTokens = new Map([
  ['usdc', USDC_CONTRACTS.ethereum],
  ['usdt', ETHEREUM_USDT],
  ['weth', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2']
]);
const uniswapPool = '0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc';

function integerInput(value, field, maximum) {
  const serialized = String(value);
  if (!/^(0|[1-9]\d{0,12})$/.test(serialized) || Number(serialized) > maximum) {
    refuse('INVALID_INTEGER', `Use a whole ${field} between 0 and ${maximum}.`);
  }
  return Number(serialized);
}

function requireAgreement(values, message) {
  if (values[0] !== values[1]) refuse('CHAIN_SOURCE_DISAGREEMENT', message, 503);
  return values[0];
}

async function executionBlock(rpc, tag, now, network = ethereum) {
  function verify(row, requested) {
    sourceCheck(/^0x[0-9a-f]{64}$/.test(row?.hash));
    const height = quantity(row.number);
    sourceCheck(requested === 'finalized' || quantity(requested) === height);
    const timestamp = quantity(row.timestamp);
    const age = BigInt(Math.floor(now() / 1000)) - timestamp;
    sourceCheck(age >= -15n);
    if (tag === 'finalized' && age > 1800n) refuse('STALE_FINALIZED_BLOCK', 'Ethereum finalized block is older than 30 minutes.', 503);
    return { hash: row.hash, height: height.toString(), timestamp: timestamp.toString() };
  }
  const rows = await rpc.both([{ method: 'eth_chainId' }, { method: 'eth_getBlockByNumber', params: [tag, false] }]);
  const blocks = rows.map(([chainId, row]) => {
    sourceCheck(quantity(chainId) === network.chainId);
    return verify(row, tag);
  });
  if (tag === 'finalized' && blocks[0].height !== blocks[1].height) {
    const heights = blocks.map(block => BigInt(block.height));
    const [earlier, later] = heights[0] < heights[1] ? [0, 1] : [1, 0];
    if (heights[later] - heights[earlier] > 64n) refuse('CHAIN_SOURCE_DISAGREEMENT', 'Ethereum finalized heights differ by more than 64 blocks.', 503);
    // The earlier provider already attested to this block. Only the later one needs a second read.
    const pinned = '0x' + heights[earlier].toString(16);
    const [row] = await rpc.batch(later, [{ method: 'eth_getBlockByNumber', params: [pinned, false] }]);
    blocks[later] = verify(row, pinned);
  }
  requireAgreement(blocks.map(block => block.hash), 'Ethereum RPCs disagree on the block hash.');
  requireAgreement(blocks.map(block => block.height), 'Ethereum RPCs disagree on the block height.');
  requireAgreement(blocks.map(block => block.timestamp), 'Ethereum RPCs disagree on the block timestamp.');
  return blocks[0];
}

async function finalizedBlock(rpc, { now, finalizedAnchor }) {
  const cached = finalizedAnchor?.get();
  if (cached) return { block: cached.block, reused: cached };
  const block = await executionBlock(rpc, 'finalized', now);
  finalizedAnchor?.set({ block, verifiedAt: now(), sources: rpc.evidence.map(({ operator, batches }) => ({ operator, batches: [...batches] })) });
  return { block };
}

function fixedNumber(raw, divisor, maximum) {
  if (raw > divisor * BigInt(maximum)) refuse('CANONICAL_RANGE_REFUSAL', 'The response exceeds the canonical range.');
  for (let places = 6; places >= 0; places--) {
    const formatted = canonicalDecimal(formatRatio(raw, divisor, places));
    const number = Number(formatted);
    if (canonicalDecimal(String(number)) === formatted) return { number, places };
  }
  refuse('CANONICAL_PRECISION_REFUSAL', 'The response does not fit the canonical numeric format.');
}

function evidence(rpc, block, exact, reused) {
  const sources = reused ? rpc.evidence.map(({ operator, batches }, index) => ({ operator, batches: [...reused.sources[index].batches, ...batches] })) : rpc.evidence;
  return { status: 'ok', verified_answer: true, fallback: false, block, ...exact,
    verification: { method: 'two_operator_exact_agreement', sources, rpc_cost: rpc.stats(),
      ...(reused ? { finalized_anchor_reused: true, finalized_anchor_verified_at: new Date(reused.verifiedAt).toISOString() } : {}) } };
}

const wbtcReserveFeed = '0xa81fe04086865e63e12dd3776978e49deea2ea4e';
const wbtcReserveDocs = 'https://docs.chain.link/data-feeds/smartdata';

async function reserveAttestation({ asset }, ctx) {
  if (inputText(asset, 'reserve asset').toUpperCase() !== 'WBTC') refuse('UNSUPPORTED_RESERVE_ASSET', 'Use WBTC.');
  const rpc = ctx.rpc(ethereum);
  const { block, reused } = await finalizedBlock(rpc, ctx);
  const blockRef = { blockHash: block.hash, requireCanonical: true };
  const rows = await rpc.both(['0xfeaf968c', '0x313ce567'].map(data => ({
    method: 'eth_call', params: [{ to: wbtcReserveFeed, data }, blockRef]
  })));
  const roundData = requireAgreement(rows.map(([data]) => data), 'Ethereum RPCs disagree on the Chainlink reserve round.');
  const decimals = requireAgreement(rows.map(([, value]) => value), 'Ethereum RPCs disagree on the Chainlink reserve precision.');
  sourceCheck(typeof roundData === 'string' && /^0x[a-f0-9]{320}$/i.test(roundData) &&
    typeof decimals === 'string' && /^0x[a-f0-9]{64}$/i.test(decimals) && BigInt(decimals) === 8n);
  const [round, satoshis, started, updated, answered] = roundData.slice(2).match(/.{64}/g).map(value => BigInt('0x' + value));
  sourceCheck(satoshis >= 50n && satoshis <= 2_100_000_000_000_000n && round > 0n && round < (1n << 80n) &&
    answered === round && started > 0n && started <= updated && updated <= BigInt(block.timestamp));
  if (BigInt(block.timestamp) - updated > 36n * 3600n) refuse('STALE_RESERVE_ROUND', 'The latest finalized reserve observation is older than 36 hours.', 503);
  return { answer: { attested_reserve: Number((satoshis + 50n) / 100n), asset: 'WBTC', block: block.height, source: wbtcReserveDocs },
    policy: { scope: 'WBTC Chainlink reserve value at a two-operator agreed finalized Ethereum block. BTC micro-units are rounded to the nearest integer.' },
    result: evidence(rpc, block, { contract: wbtcReserveFeed, attested_satoshis: satoshis.toString(), oracle_round: round.toString(),
      oracle_observed_at: new Date(Number(updated) * 1000).toISOString() }, reused) };
}

export const reserveAttestationEndpoint = demandRoute('ASSET_RESERVE_ATTESTATION_GENERAL', 'wbtc-finalized-chainlink-reserve', [3, 3],
  'Read WBTC Chainlink reserve at a verified finalized Ethereum block.', [parameter('asset', 'Use WBTC.')],
  { attested_reserve: 'micro-units of the underlying asset', asset: null, block: null, source: null }, reserveAttestation);

const POLYGON_POS = Object.freeze({
  chainId: 137n, name: 'Polygon PoS', providers: [
    { operator: 'dRPC', url: 'https://polygon.drpc.org', maxBatchItems: 3 },
    { operator: 'Tenderly', url: 'https://tenderly.rpc.polygon.community' }
  ]
});
// dRPC's free Arbitrum endpoint and PublicNode hold no historical state; Tenderly and Blast serve it.
const ARBITRUM_STATE = Object.freeze({
  chainId: 42161n, name: 'Arbitrum One', providers: [
    { operator: 'Tenderly', url: 'https://arbitrum.gateway.tenderly.co' },
    { operator: 'Blast', url: 'https://arbitrum-one.public.blastapi.io' }
  ]
});
const ETHEREUM_STATE = Object.freeze({
  chainId: 1n, name: 'Ethereum', providers: [
    { operator: 'dRPC', url: 'https://ethereum.drpc.org', maxBatchItems: 3 },
    { operator: 'Tenderly', url: 'https://mainnet.gateway.tenderly.co' }
  ]
});
const metricChains = new Map([
  ['ethereum', { network: ETHEREUM_STATE, symbol: 'ETH' }], ['polygon', { network: POLYGON_POS, symbol: 'POL' }], ['arbitrum', { network: ARBITRUM_STATE, symbol: 'ETH' }]
]);
const chainAliases = { eth: 'ethereum', mainnet: 'ethereum', 'ethereum-mainnet': 'ethereum', '1': 'ethereum', '0x1': 'ethereum', 'eip155:1': 'ethereum',
  matic: 'polygon', 'polygon-pos': 'polygon', 'polygon-mainnet': 'polygon', '137': 'polygon', '0x89': 'polygon', 'eip155:137': 'polygon',
  'arbitrum-one': 'arbitrum', arb: 'arbitrum', '42161': 'arbitrum', '0xa4b1': 'arbitrum', 'eip155:42161': 'arbitrum' };

export function metricChain(value) {
  const label = String(value ?? 'ethereum').trim().toLowerCase().replace(/[\s_]+/g, '-') || 'ethereum';
  return metricChains.get(chainAliases[label] ?? label);
}

export function metricName(value) {
  const label = String(value ?? 'balance').trim().toLowerCase().replace(/[\s-]+/g, '_') || 'balance';
  if (['balance', 'native_balance', 'eth_balance', 'wallet_balance'].includes(label)) return 'balance';
  if (['tx_count', 'transaction_count', 'nonce', 'txcount', 'transactions'].includes(label)) return 'tx_count';
}

async function nativeBalance({ address: requested, block: height, chain = 'ethereum', metric = 'balance' }, ctx) {
  const target = metricChain(chain), kind = metricName(metric);
  if (!target || !kind) refuse('UNSUPPORTED_SCOPE', 'Use chain ethereum, polygon or arbitrum and metric balance or tx_count.');
  const account = address(requested);
  const tag = '0x' + integerInput(height, 'block number', 1e12).toString(16);
  const rpc = ctx.rpc(target.network);
  const block = await executionBlock(rpc, tag, ctx.now, target.network);
  const reads = [{ method: 'eth_getBalance', params: [account, { blockHash: block.hash, requireCanonical: true }] }];
  if (kind === 'tx_count') reads.push({ method: 'eth_getTransactionCount', params: [account, { blockHash: block.hash, requireCanonical: true }] });
  const rows = await rpc.both(reads);
  const raw = requireAgreement(rows.map(([value]) => quantity(value)), `${target.network.name} RPCs disagree on the balance.`);
  const value = fixedNumber(raw, 10n ** 9n, 1e20);
  const count = kind === 'tx_count' ? requireAgreement(rows.map(([, nonce]) => quantity(nonce)), `${target.network.name} RPCs disagree on the transaction count.`) : undefined;
  return { answer: { balance_gwei: value.number, ...(count === undefined ? {} : { tx_count: Number(count) }), address: account, block: block.height, chain: [...metricChains].find(([, row]) => row === target)[0] },
    policy: { scope: `Native ${target.symbol} balance${count === undefined ? '' : ' and outgoing transaction count (nonce)'} at the requested canonical ${target.network.name} block. Gwei rounded to the disclosed decimal places (up to six). Evidence preserves raw wei.` },
    result: evidence(rpc, block, { balance_wei: raw.toString(), ...(count === undefined ? {} : { tx_count: count.toString() }), rounding_decimal_places: value.places }) };
}

// Ethereum mainnet contracts the node may name by ticker, with the decimals each one reports.
const supplyTokens = new Map([
  ['usdc', [ethereumTokens.get('usdc'), 6n]], ['usdt', [ethereumTokens.get('usdt'), 6n]], ['weth', [ethereumTokens.get('weth'), 18n]],
  ['dai', ['0x6b175474e89094c44da98b954eedeac495271d0f', 18n]], ['link', ['0x514910771af9ca656af840dff83e8264ecf986ca', 18n]],
  ['wbtc', ['0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', 8n]], ['uni', ['0x1f9840a85d5af5bf1d1762f925bdaddc4201f984', 18n]],
  ['shib', ['0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce', 18n]]
]);

/** "USDC", "ethereum:USDC", "USDC on Ethereum" and a bare contract address all name an Ethereum token; other chains stay unsupported. */
export function supplyToken(value) {
  const text = String(value ?? '').trim().toLowerCase().replace(/^(?:ethereum(?: mainnet)?[: ]+|eip155:1:)/, '')
    .replace(/\s+(?:on ethereum(?: mainnet)?|\(ethereum\))$/, '').replace(/\s+(?:token|total supply)$/, '');
  const known = supplyTokens.get(text);
  if (known) return { contract: known[0], decimals: known[1] };
  if (!/^0x[a-f0-9]{40}$/.test(text)) return undefined;
  return { contract: text, decimals: [...supplyTokens.values()].find(([contract]) => contract === text)?.[1] ?? null };
}

async function totalSupply({ token }, ctx) {
  const named = supplyToken(inputText(token, 'Ethereum token'));
  if (!named) refuse('UNSUPPORTED_TOKEN', 'Use an Ethereum token ticker such as USDC, USDT, WETH, DAI, LINK, WBTC, UNI or SHIB, or an Ethereum contract address.');
  const { contract, decimals: pinnedDecimals } = named;
  const rpc = ctx.rpc(ethereum);
  const { block, reused } = await finalizedBlock(rpc, ctx);
  const blockRef = { blockHash: block.hash, requireCanonical: true };
  const rows = await rpc.both(['0x18160ddd', '0x313ce567'].map(data => ({
    method: 'eth_call', params: [{ to: contract, data }, blockRef]
  })));
  sourceCheck(rows.every(row => row.every(word => typeof word === 'string' && /^0x[a-f0-9]{64}$/i.test(word))));
  const raw = requireAgreement(rows.map(([value]) => BigInt(value)), 'Ethereum RPCs disagree on totalSupply().');
  const decimals = requireAgreement(rows.map(([, value]) => BigInt(value)), 'Ethereum RPCs disagree on decimals().');
  sourceCheck(decimals <= 36n && (pinnedDecimals === null || decimals === pinnedDecimals));
  const value = fixedNumber(raw, 10n ** decimals, 1e15);
  return { answer: { total_supply: value.number },
    policy: { scope: 'Contract totalSupply() at an agreed recent finalized Ethereum block. The whole-token number uses up to six decimal places as disclosed in evidence.' },
    result: evidence(rpc, block, { contract, supply_base_units: raw.toString(), decimals: Number(decimals), rounding_decimal_places: value.places }, reused) };
}

async function validatorBalance({ validator_index }, { read, answer, now }) {
  const index = String(integerInput(validator_index, 'validator index', 1e9));
  async function header(origin, id) {
    const { data, source } = await read(`${origin}/eth/v1/beacon/headers/${id}`, { limit: 8192 });
    const block = data?.data?.header?.message;
    sourceCheck(data?.finalized === true && data.execution_optimistic === false && data.data?.canonical === true &&
      /^0x[a-f0-9]{64}$/.test(data.data?.root) &&
      /^0x[a-f0-9]{64}$/.test(block?.state_root) && /^(0|[1-9][0-9]{0,8})$/.test(block?.slot));
    const slot = Number(block.slot);
    if (id !== 'finalized') sourceCheck(block.slot === id);
    const age = Math.floor(now() / 1000) - (1606824023 + 12 * slot);
    sourceCheck(age >= -15);
    if (age > 1800) refuse('STALE_FINALIZED_STATE', 'The Ethereum finalized beacon state is older than 30 minutes.', 503);
    return { source, slot, blockRoot: data.data.root, stateRoot: block.state_root };
  }
  const headers = await Promise.all(beaconOrigins.map(origin => header(origin, 'finalized')));
  const [earlier, later] = headers[0].slot <= headers[1].slot ? [0, 1] : [1, 0];
  const pinned = headers[earlier];
  const distance = headers[later].slot - pinned.slot;
  if (distance > 64) refuse('CHAIN_SOURCE_DISAGREEMENT', 'Beacon finalized slots differ by more than two epochs.', 503);
  // At a checkpoint transition, the higher head must independently confirm the earlier slot.
  const corroboration = distance === 0 ? headers[later] : await header(beaconOrigins[later], String(pinned.slot));
  requireAgreement([pinned.blockRoot, corroboration.blockRoot], 'Beacon sources disagree on the finalized block root.');
  const root = requireAgreement([pinned.stateRoot, corroboration.stateRoot], 'Beacon sources disagree on the finalized state root.');
  const validators = await Promise.all(beaconOrigins.map(origin => read(`${origin}/eth/v1/beacon/states/${root}/validators/${index}`, { limit: 8192 })));
  const records = validators.map(({ data }) => {
    const validator = data?.data?.validator;
    sourceCheck(data.finalized === true && data.execution_optimistic === false && data.data?.index === index &&
      /^0x[a-f0-9]{96}$/.test(validator?.pubkey) && /^(0|[1-9][0-9]{0,12})$/.test(validator.effective_balance));
    return validator;
  });
  const pubkey = requireAgreement(records.map(row => row.pubkey), 'Beacon sources disagree on the validator public key.');
  const gwei = Number(requireAgreement(records.map(row => row.effective_balance), 'Beacon sources disagree on effective balance.'));
  sourceCheck(gwei <= 2.1e12);
  return answer({ effective_balance: gwei }, { scope: 'Effective balance at the common finalized Ethereum beacon state.' },
    [...headers, ...(distance ? [corroboration] : []), ...validators].map(row => row.source),
    { state_root: root, block_root: pinned.blockRoot, finalized_slot: pinned.slot, validator_index: index, validator_pubkey: pubkey });
}

async function hashprice({ block_height }, { read, answer }) {
  const height = integerInput(block_height, 'Bitcoin block height', 100_000_000);
  function verify(block) {
    sourceCheck(block?.height === height && /^[a-f0-9]{64}$/.test(block.id) &&
      Number.isInteger(block.bits) && block.bits >= 0 && block.bits <= 0xffffffff);
    return block;
  }
  async function explorer(url, limit) {
    const { data, source } = await read(url, { limit, timeoutMs: 3500 });
    return { block: verify(Array.isArray(data) ? data[0] : null), source };
  }
  const primary = await Promise.allSettled([
    explorer('https://blockstream.info/api/blocks/' + height, 32_768),
    explorer('https://mempool.emzy.de/api/v1/blocks/' + height, 65_536)
  ]);
  const unavailable = primary.filter(result => result.status === 'rejected');
  for (const result of unavailable) {
    if (result.reason.code !== 'SOURCE_UNAVAILABLE' || unavailable.length !== 1) throw result.reason;
  }
  const reads = primary.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  if (unavailable.length) {
    const { data, source } = await read(`https://api.blockcypher.com/v1/btc/main/blocks/${height}?txstart=0&limit=1`,
      { limit: 8192, timeoutMs: 3500 });
    sourceCheck(data?.chain === 'BTC.main');
    reads.push({ block: verify({ id: data.hash, height: data.height, bits: data.bits }), source });
  }
  const blocks = reads.map(row => row.block);
  const blockHash = requireAgreement(blocks.map(block => block.id), 'Bitcoin sources disagree on the block hash.');
  const bits = requireAgreement(blocks.map(block => block.bits), 'Bitcoin sources disagree on the block difficulty bits.');
  const exponent = bits >>> 24;
  const mantissa = bits & 0x7fffff;
  sourceCheck(exponent >= 3 && exponent <= 32 && mantissa > 0 && (bits & 0x800000) === 0);
  const target = BigInt(mantissa) << BigInt(8 * (exponent - 3));
  const difficultyOneTarget = 65_535n << 208n;
  sourceCheck(target <= difficultyOneTarget && BigInt('0x' + blockHash) <= target);
  const subsidy = 5_000_000_000n >> BigInt(Math.floor(height / 210_000));
  const workNumerator = difficultyOneTarget * 2n ** 32n;
  const expectedSats = Number(formatRatio(subsidy * target * 10n ** 15n * 86_400n, workNumerator, 6));
  if (expectedSats < 1 || expectedSats > 1e9) refuse('CANONICAL_RANGE_REFUSAL', 'Subsidy-only hashprice is outside the canonical range.');
  return answer({
    hashprice_sats_per_ph_day: expectedSats, block_height: height,
    hashrate_eh_s: Number(formatRatio(workNumerator, target * 600n * 10n ** 18n, 6))
  }, { scope: 'Bitcoin mainnet subsidy-only hashprice from block difficulty. Implied network hashrate assumes 600 seconds per block.' },
  reads.map(row => row.source), { block_hash: blockHash, difficulty_bits: bits, subsidy_sats: subsidy.toString(),
    ...(unavailable.length ? { reserve_used: true } : {}) });
}

async function poolLiquidity({ pool, chain }, ctx) {
  const id = inputText(pool, 'pool address').toLowerCase();
  if (inputText(chain, 'chain').toLowerCase() !== 'ethereum' || id !== uniswapPool) {
    refuse('UNSUPPORTED_LIQUIDITY_POOL', 'Use the Ethereum Uniswap V2 USDC/WETH pool address.');
  }
  const rpc = ctx.rpc(ethereum);
  const [state, usdcQuote, wethQuote] = await Promise.all([
    (async () => {
      const anchor = await finalizedBlock(rpc, ctx);
      const rows = await rpc.both(['0x0dfe1681', '0xd21220a7', '0x0902f1ac'].map(data => ({
        method: 'eth_call', params: [{ to: id, data }, { blockHash: anchor.block.hash, requireCanonical: true }]
      })));
      return { ...anchor, rows };
    })(),
    corroboratedUsdQuote('USDC', ctx), corroboratedUsdQuote('ETH', ctx)
  ]);
  const { block, reused, rows } = state;
  const [token0, token1, reserves] = rows[0];
  const addressWord = token => '0x' + '0'.repeat(24) + ethereumTokens.get(token).slice(2);
  sourceCheck(token0 === addressWord('usdc') && token1 === addressWord('weth') &&
    rows[1][0] === token0 && rows[1][1] === token1 && /^0x[0-9a-f]{192}$/.test(reserves));
  requireAgreement([reserves, rows[1][2]], 'Ethereum RPCs disagree on the pool reserves.');
  const [usdc, weth, stamp] = reserves.slice(2).match(/.{64}/g).map(word => BigInt('0x' + word));
  sourceCheck([usdc, weth].every(value => value > 0n && value < 2n ** 112n) && stamp < 2n ** 32n);
  const [a, b] = [decimal(usdcQuote.coinbaseExact), decimal(wethQuote.coinbaseExact)];
  const aDivisor = a.d * 10n ** 6n, bDivisor = b.d * 10n ** 18n;
  const value = fixedNumber(usdc * a.n * bDivisor + weth * b.n * aDivisor, aDivisor * bDivisor, 1e12);
  if (value.number < 1) refuse('CANONICAL_RANGE_REFUSAL', 'Pool reserve value is below the canonical minimum.');
  return {
    answer: { liquidity_usd: value.number },
    policy: { scope: 'USD value of both finalized Uniswap V2 contract reserves at current Coinbase reference prices corroborated by Kraken. WETH uses the ETH reference.' },
    result: evidence(rpc, block, {
      pool: id, reserves_base_units: { USDC: usdc.toString(), WETH: weth.toString() },
      prices_usd: { USDC: usdcQuote.prices[0], WETH: wethQuote.prices[0] },
      exact_prices_usd: { USDC: usdcQuote.coinbaseExact, WETH: wethQuote.coinbaseExact }, rounding_decimal_places: value.places,
      price_sources: [...usdcQuote.sources, ...wethQuote.sources]
    }, reused)
  };
}

export const chainStateEndpoints = [
  demandRoute('ONCHAIN_METRIC_VERIFY_GENERAL', 'ethereum-balance-at-block', [4, 4],
    'Native ETH balance at an explicit Ethereum mainnet block, with two hash-pinned state reads.',
    [parameter('address', 'Ethereum address.'), parameter('block', 'Explicit block height.', 'integer'),
      { ...parameter('chain', 'Use ethereum.'), optional: true }, { ...parameter('metric', 'Use balance.'), optional: true }],
    { balance_gwei: 'Gwei', address: null, block: null, chain: null }, nativeBalance, ['tx_count']),
  demandRoute('TOKEN_TOTAL_SUPPLY_VERIFY_GENERAL', 'ethereum-token-supply', [1, 1],
    'Finalized Ethereum totalSupply() for an explicit USDC or WETH contract.',
    [parameter('token', 'Use ethereum:USDC or ethereum:WETH.')], { total_supply: 'whole tokens' }, totalSupply),
  demandRoute('VALIDATOR_PERFORMANCE_VERIFY_GENERAL', 'beacon-validator-balance', [3, 3],
    'Ethereum validator effective balance at a finalized beacon state confirmed by two operators.',
    [parameter('validator_index', 'Ethereum mainnet beacon validator index.', 'integer')], { effective_balance: 'gwei' }, validatorBalance),
  demandRoute('MINING_HASHPRICE_VERIFY_GENERAL', 'bitcoin-hashprice', [3, 3],
    'Subsidy-only hashprice at a Bitcoin mainnet block height, with block identity and difficulty corroborated by two sources.',
    [parameter('block_height', 'Bitcoin mainnet block height.', 'integer')],
    { hashprice_sats_per_ph_day: 'sats per PH/s per day', block_height: null, hashrate_eh_s: 'EH/s' }, hashprice, ['hashprice_usd_per_ph_day']),
  demandRoute('LIQUIDITY_DEPTH_VERIFY_GENERAL', 'uniswap-pool-liquidity', [3, 3],
    'USD value of finalized reserves for the Ethereum Uniswap V2 USDC/WETH pool with corroborated USD spot references.',
    [parameter('pool', 'Use the USDC/WETH Uniswap V2 pool address ' + uniswapPool + '.'),
      parameter('chain', 'Use ethereum.')], { liquidity_usd: 'USD' }, poolLiquidity)
];

export function chainStateSession(network, { fetchImpl, signal }) {
  return createRpcSession(network, { fetchImpl, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]), rpcTimeoutMs: 6000 });
}
