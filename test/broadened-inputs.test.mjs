import assert from 'node:assert/strict';
import test from 'node:test';
import { capitalizationSymbol } from '../src/intent-market.mjs';
import { metricChain, metricName } from '../src/intent-chain-state.mjs';
import { swapPairKey } from '../src/intent-portfolio.mjs';
import { createIntentExpansion } from '../src/intent-expansion.mjs';
import { createV2Handler } from '../src/v2.mjs';

test('the same ETH/USDC swap written other ways maps to one key; other pairs stay unsupported', () => {
  for (const written of ['ETH/USDC', 'eth-usdc', 'ETH → USDC', 'ETH to USDC', 'sell 1 ETH for USDC', 'WETH/USDC', ' eth / usdc ']) {
    assert.equal(swapPairKey(written), 'ETH/USDC', written);
  }
  for (const other of ['ETH/USDT', 'BTC/USDC', 'ETH', '', undefined, 'ETH/USDC/DAI']) assert.notEqual(swapPairKey(other), 'ETH/USDC', String(other));
});

test('market capitalization accepts names and tickers of listed crypto assets and refuses the rest', () => {
  for (const [written, symbol] of [['BTC', 'BTC'], ['Bitcoin', 'BTC'], ['ripple', 'XRP'], ['XRP market cap', 'XRP'], ['the price of ethereum', 'ETH'],
    ['Shiba Inu', 'SHIB'], ['MATIC', 'POL'], ['bitcoin cash', 'BCH']]) assert.equal(capitalizationSymbol(written), symbol, written);
  for (const other of ['Apple Inc', 'bitcoincash2', 'S&P 500']) assert.throws(() => capitalizationSymbol(other), { code: 'UNSUPPORTED_ASSET' }, other);
});

test('on-chain metric chain and metric names accept the node\'s and common spellings', () => {
  assert.equal(metricChain(undefined).network.chainId, 1n);
  for (const [written, chainId] of [['Ethereum', 1n], ['eth', 1n], ['polygon', 137n], ['Polygon PoS', 137n], ['matic', 137n], ['arbitrum', 42161n], ['Arbitrum One', 42161n], ['42161', 42161n]]) {
    assert.equal(metricChain(written).network.chainId, chainId, written);
  }
  assert.equal(metricChain('solana'), undefined);
  for (const written of ['balance', 'Balance', 'native balance']) assert.equal(metricName(written), 'balance');
  for (const written of ['tx_count', 'transaction count', 'Nonce', 'tx-count']) assert.equal(metricName(written), 'tx_count');
  assert.equal(metricName('gas used'), undefined);
});

test('email security answers any standard DNS type and maps SPF and DMARC to TXT, with the status both resolvers report', async () => {
  const queries = [];
  const handler = createV2Handler({ missionExpansion: createIntentExpansion({
    fetchImpl: async url => {
      const { searchParams } = new URL(url);
      const name = searchParams.get('name'), type = searchParams.get('type');
      queries.push(`${type} ${name}`);
      const missing = name.startsWith('nope.'), code = { A: 1, TXT: 16, MX: 15 }[type];
      return Response.json(missing
        ? { Status: 3, TC: false, Question: [{ name, type: code }] }
        : { Status: 0, TC: false, Question: [{ name, type: code }], Answer: [{ name: `${name}.`, type: code, TTL: 60, data: type === 'MX' ? '10 mx.example.com.' : '"v=spf1 -all"' }] },
      { headers: { 'content-type': 'application/dns-json' } });
    }
  }) });
  const ask = async (domain, record_type) => {
    const response = await handler(new Request('https://test.example/v2/mail-dns-status?' + new URLSearchParams({ domain, record_type })));
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await ask('example.com', 'MX')).body.lookup_ok, true);
  assert.equal((await ask('example.com', 'txt')).body.lookup_ok, true);
  assert.equal((await ask('example.com', 'SPF')).body.lookup_ok, true);
  assert.equal((await ask('example.com', 'DMARC')).body.lookup_ok, true);
  assert.ok(queries.includes('TXT _dmarc.example.com'), 'DMARC reads the _dmarc owner name');
  assert.equal((await ask('nope.example.com', 'A')).body.lookup_ok, false);
  const refused = await ask('example.com', 'BOGUS');
  assert.equal(refused.status, 422);
  assert.equal(refused.body.error.code, 'UNSUPPORTED_EMAIL_DNS_TYPE');
});

test('the production Ethereum RPC override never redirects Polygon or Arbitrum reads', async () => {
  for (const [chain, host] of [['polygon', 'polygon'], ['arbitrum', 'arbitrum'], ['ethereum', 'override.example']]) {
    const hosts = new Set();
    const handler = createV2Handler({ missionExpansion: createIntentExpansion({
      ethereumRpcProviders: [{ operator: 'one', url: 'https://one.override.example' }, { operator: 'two', url: 'https://two.override.example' }],
      fetchImpl: async url => { hosts.add(new URL(url).hostname); return new Response('{}', { status: 500 }); }
    }) });
    await handler(new Request('https://test.example/v2/ethereum-balance-at-block?' + new URLSearchParams({ address: '0x' + '1'.repeat(40), block: '100', chain })));
    assert.ok(hosts.size > 0 && [...hosts].every(name => name.includes(host)), `${chain} read from ${[...hosts].join(', ')}`);
  }
});
