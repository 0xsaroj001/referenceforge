import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createV2Handler } from '../src/v2.mjs';
import { createIntentExpansion } from '../src/intent-expansion.mjs';

const now = Date.parse('2026-11-16T17:00:00Z');
const height = '0x1e84800';
const originalHash = '0x' + 'aa'.repeat(32);
const otherHash = '0x' + 'bb'.repeat(32);
const clock = '0x' + (now / 1000 - 750).toString(16);
const word = value => '0x' + value.toString(16).padStart(64, '0');

function workerWithRpc({ sameHeightFork = false, finalizedAnchorTtlMs = 0, reserveAgeSeconds = 900 } = {}) {
  const stateBlocks = [];
  const blockReads = [];
  let current = now;
  let breakState = false;
  const fetchImpl = async (url, options) => {
    const publicNode = new URL(url).hostname === 'ethereum-rpc.publicnode.com';
    return Response.json(JSON.parse(options.body).map(({ jsonrpc, id, method, params }) => {
      let result;
      if (method === 'eth_chainId') result = '0x1';
      if (method === 'eth_getBlockByNumber') {
        blockReads.push([publicNode, params[0]]);
        result = { hash: originalHash, number: height, timestamp: clock };
        if (publicNode && params[0] === 'finalized') {
          result.hash = otherHash;
          if (!sameHeightFork) result.number = '0x1e84820';
        }
      }
      if (method === 'eth_call') {
        stateBlocks.push(params[1]);
        if (params[0].to === '0xa81fe04086865e63e12dd3776978e49deea2ea4e') {
          const observed = BigInt(now / 1000 - reserveAgeSeconds);
          const reserve = breakState && publicNode ? 12_345_649n : 12_345_650n;
          result = params[0].data === '0x313ce567' ? word(8n) :
            '0x' + [42n, reserve, observed - 10n, observed, 42n].map(value => word(value).slice(2)).join('');
        } else result = params[0].data === '0x18160ddd' ? word(breakState && publicNode ? 12n : 12_345_678n) : word(6n);
      }
      return { jsonrpc, id, result };
    }));
  };
  const handle = createV2Handler({ missionExpansion: createIntentExpansion({ fetchImpl, now: () => current, finalizedAnchorTtlMs }) });
  const request = () => handle(new Request('https://referenceforge.test/v2/ethereum-token-supply?token=ethereum%3AUSDC'));
  const reserve = () => handle(new Request('https://referenceforge.test/v2/wbtc-finalized-chainlink-reserve?asset=WBTC'));
  return { request, reserve, stateBlocks, blockReads, advance: ms => { current += ms; }, disagree: () => { breakState = true; } };
}

test('WBTC reserve preserves raw satoshis and refuses stale or conflicting pinned oracle data', async () => {
  const worker = workerWithRpc();
  const response = await worker.reserve();
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.attested_reserve, 123457);
  assert.equal(payload.evidence.attested_satoshis, '12345650');
  assert.equal(payload.evidence.oracle_round, '42');
  assert.deepEqual(worker.stateBlocks, Array(4).fill({ blockHash: originalHash, requireCanonical: true }));
  worker.disagree();
  assert.equal((await (await worker.reserve()).json()).error.code, 'CHAIN_SOURCE_DISAGREEMENT');
  const stale = await workerWithRpc({ reserveAgeSeconds: 40 * 3600 }).reserve();
  assert.equal(stale.status, 503);
  assert.equal((await stale.json()).error.code, 'STALE_RESERVE_ROUND');
});

test('token supply uses the common finalized block across a checkpoint boundary', async () => {
  const { request, stateBlocks, blockReads } = workerWithRpc();
  const response = await request();
  assert.equal(response.status, 200);
  const answer = await response.json();
  assert.equal(answer.total_supply, 12.345678);
  assert.equal(answer.evidence.supply_base_units, '12345678');
  assert.deepEqual(stateBlocks, Array(4).fill({ blockHash: originalHash, requireCanonical: true }));
  assert.deepEqual(blockReads, [[false, 'finalized'], [true, 'finalized'], [true, height]]);
});

test('recent finalized proof is reused but state disagreement and expired proof take the live path', async () => {
  const { request, blockReads, stateBlocks, advance, disagree } = workerWithRpc({ finalizedAnchorTtlMs: 20_000 });
  const cold = await (await request()).json();
  advance(1000);
  const warm = await (await request()).json();
  assert.equal(warm.total_supply, cold.total_supply);
  assert.deepEqual(warm.evidence.block, cold.evidence.block);
  assert.equal(warm.evidence.verification.finalized_anchor_reused, true);
  assert.equal(warm.evidence.verification.finalized_anchor_verified_at, new Date(now).toISOString());
  assert.equal(warm.evidence.verification.rpc_cost.http_requests, 2);
  assert.deepEqual(warm.evidence.verification.sources.map(source => source.batches.map(batch => batch.methods)),
    cold.evidence.verification.sources.map(source => source.batches.map(batch => batch.methods)));
  assert.equal(blockReads.length, 3);
  assert.equal(stateBlocks.length, 8);

  disagree();
  const mismatch = await request();
  assert.equal(mismatch.status, 503);
  assert.equal((await mismatch.json()).error.code, 'CHAIN_SOURCE_DISAGREEMENT');
  assert.equal(blockReads.length, 3);

  advance(19_000);
  await request();
  assert.equal(blockReads.length, 6);
});

test('token supply refuses conflicting finalized hashes at the same height', async () => {
  const { request, stateBlocks } = workerWithRpc({ sameHeightFork: true });
  const response = await request();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'CHAIN_SOURCE_DISAGREEMENT');
  assert.deepEqual(stateBlocks, []);
});

test('pool prices start before the block witness returns and reserves are still hash pinned', async () => {
  const blockGate = Promise.withResolvers();
  const pricesStarted = Promise.withResolvers();
  const prices = [];
  const statePins = [];
  const calls = {
    '0x0dfe1681': word(0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48n),
    '0xd21220a7': word(0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2n),
    '0x0902f1ac': word(10_000_000n) + word(10n ** 18n).slice(2) + word(0n).slice(2)
  };
  const handler = createV2Handler({ missionExpansion: createIntentExpansion({ now: () => now, fetchImpl: async (url, options) => {
    const parsed = new URL(url);
    if (options.method === 'POST') {
      const rows = await Promise.all(JSON.parse(options.body).map(async ({ jsonrpc, id, method, params }) => {
        let result;
        if (method === 'eth_chainId') result = '0x1';
        if (method === 'eth_getBlockByNumber') {
          await blockGate.promise;
          result = { hash: originalHash, number: height, timestamp: clock };
        }
        if (method === 'eth_call') {
          statePins.push(params[1]);
          result = calls[params[0].data];
        }
        return { jsonrpc, id, result };
      }));
      return Response.json(rows);
    }
    prices.push(parsed.hostname);
    if (prices.length === 4) pricesStarted.resolve();
    if (parsed.hostname === 'api.coinbase.com') {
      const base = parsed.pathname.includes('USDC') ? 'USDC' : 'ETH';
      return Response.json({ data: { base, currency: 'USD', amount: base === 'USDC' ? '1' : '2000' } });
    }
    const symbol = parsed.searchParams.get('symbol');
    return Response.json({ error: [], result: { trades: [{ symbol, quote_asset: 'USD', price: symbol === 'USDC/USD' ? '1' : '2000', trade_ts: new Date(now).toISOString() }] } });
  } }) });
  const pool = '0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc';
  const pending = handler(new Request(`https://referenceforge.test/v2/uniswap-pool-liquidity?chain=ethereum&pool=${pool}`));
  const timer = setTimeout(() => pricesStarted.reject(new Error('Prices did not start while the chain reads were pending')), 1000);
  try {
    await pricesStarted.promise;
    assert.equal(statePins.length, 0);
  } finally {
    clearTimeout(timer);
    blockGate.resolve();
  }
  const response = await pending;
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.liquidity_usd, 2010);
  assert.equal(body.evidence.price_sources.length, 4);
  assert.deepEqual(statePins, Array(6).fill({ blockHash: originalHash, requireCanonical: true }));
});

function beaconWorker({ gap = 32, fork = false, pinnedFinalized = true } = {}) {
  const slot = Math.floor((now / 1000 - 1606824023) / 12) - 64;
  const validatorPaths = [];
  const missionExpansion = createIntentExpansion({ now: () => now, fetchImpl: async url => {
    const { hostname, pathname } = new URL(url);
    const requested = pathname.split('/').at(-1);
    if (pathname.includes('/headers/')) {
      const primary = hostname === 'lodestar-mainnet.chainsafe.io';
      const reportedSlot = requested === 'finalized' && !primary ? slot + gap : slot;
      const alternate = reportedSlot !== slot || (fork && !primary);
      const root = alternate ? otherHash : originalHash;
      return Response.json({ finalized: requested === 'finalized' || pinnedFinalized, execution_optimistic: false,
        data: { root, canonical: true, header: { message: { slot: String(reportedSlot), state_root: root } } } });
    }
    validatorPaths.push(pathname);
    return Response.json({ finalized: true, execution_optimistic: false,
      data: { index: '12', validator: { pubkey: '0x' + 'ab'.repeat(48), effective_balance: '32000000000' } } });
  } });
  const handler = createV2Handler({ missionExpansion });
  const run = async () => {
    const response = await handler(new Request('https://referenceforge.test/v2/beacon-validator-balance?validator_index=12'));
    return { status: response.status, body: await response.json() };
  };
  return { run, slot, validatorPaths };
}

test('validator balance verifies an earlier finalized slot at a checkpoint transition', async () => {
  const { run, slot, validatorPaths } = beaconWorker();
  const result = await run();
  assert.equal(result.status, 200);
  assert.equal(result.body.effective_balance, 32000000000);
  assert.equal(result.body.evidence.finalized_slot, slot);
  assert.equal(result.body.evidence.sources.length, 5);
  assert.deepEqual(validatorPaths, Array(2).fill(`/eth/v1/beacon/states/${originalHash}/validators/12`));
});

test('validator balance refuses a conflicting, nonfinalized or far-behind checkpoint', async () => {
  for (const [options, error] of [
    [{ fork: true }, 'CHAIN_SOURCE_DISAGREEMENT'], [{ gap: 0, fork: true }, 'CHAIN_SOURCE_DISAGREEMENT'],
    [{ pinnedFinalized: false }, 'INVALID_SOURCE_RESULT'], [{ gap: 65 }, 'CHAIN_SOURCE_DISAGREEMENT']
  ]) {
    const { run, validatorPaths } = beaconWorker(options);
    const { body } = await run();
    assert.equal(body.error.code, error);
    assert.equal(validatorPaths.length, 0);
  }
});

test('Bitcoin hashprice replaces only an unavailable witness and still requires agreement', async () => {
  const hash = '00000000000000000002a7c4c1e48d76c5a37902165a270156b7a8d72728a054';
  const block = { id: hash, height: 800000, bits: 386218132 };
  for (const scenario of ['recovered', 'both unavailable', 'conflict', 'wrong chain']) {
    let reserveReads = 0;
    const handler = createV2Handler({ missionExpansion: createIntentExpansion({ fetchImpl: async url => {
      const host = new URL(url).hostname;
      if (host === 'api.blockcypher.com') {
        reserveReads++;
        return Response.json({ chain: scenario === 'wrong chain' ? 'BTC.test' : 'BTC.main', hash, height: block.height, bits: block.bits });
      }
      if (scenario === 'conflict') return Response.json([{ ...block, bits: host === 'blockstream.info' ? block.bits + 1 : block.bits }]);
      if (host === 'mempool.emzy.de' || scenario === 'both unavailable') return new Response(null, { status: 503 });
      return Response.json([block]);
    } }) });
    const response = await handler(new Request('https://referenceforge.test/v2/bitcoin-hashprice?block_height=800000'));
    const body = await response.json();
    if (scenario === 'recovered') {
      assert.equal(response.status, 200);
      assert.equal(body.hashprice_sats_per_ph_day, 233214.268164);
      assert.equal(body.evidence.reserve_used, true);
      assert.deepEqual(body.evidence.sources.map(source => new URL(source.source_url).hostname), ['blockstream.info', 'api.blockcypher.com']);
    } else {
      assert.equal(body.error.code, { 'both unavailable': 'SOURCE_UNAVAILABLE', conflict: 'CHAIN_SOURCE_DISAGREEMENT', 'wrong chain': 'INVALID_SOURCE_RESULT' }[scenario]);
      assert.equal(Object.hasOwn(body, 'hashprice_sats_per_ph_day'), false);
    }
    assert.equal(reserveReads, ['recovered', 'wrong chain'].includes(scenario) ? 1 : 0);
  }
});
