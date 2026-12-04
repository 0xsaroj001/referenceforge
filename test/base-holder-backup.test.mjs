import assert from 'node:assert/strict';
import test from 'node:test';
import { publicDataEndpoints } from '../src/intent-public-data.mjs';

const holders = publicDataEndpoints.find(item => item.intent === 'TOKEN_HOLDER_COUNT_GENERAL').handler;
const address = '0x51c0bf55b7af8915528e8c2fc4cd98d9575f2625';
const query = { chain: 'base', token: address };

for (const mismatch of [false, true]) {
  test('Base holder backup verifies the indexed contract, mismatch=' + mismatch, async () => {
    const run = () => holders(query, {
      answer: result => result,
      async read(url) {
        if (url.includes('/token/')) throw Object.assign(new Error('offline'), { code: 'SOURCE_UNAVAILABLE' });
        const apiData = { address_hash: mismatch ? address.slice(0,-1) + '0' : address, type: 'ERC-20', symbol: 'UOF', holders_count: '4' };
        assert.equal(url, 'https://base.blockscout.com/api/v2/tokens/' + address);
        return { data: apiData, source: { source_url: url } };
      }
    });
    if (mismatch) await assert.rejects(run, { code: 'INVALID_SOURCE_RESULT' });
    else assert.deepEqual(await run(), { token: address, chain: 'base', token_symbol: 'UOF', holders_count: 4 });
  });
}
