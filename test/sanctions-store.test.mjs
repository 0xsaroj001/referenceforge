import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { resolve } from 'node:path';

test('only the canonical sanctions store starts and renews the refresh alarm', async () => {
  const name = 'sanctions-store-test', mainModule = `${name}.mjs`;
  const output = await build({
    stdin: { resolveDir: resolve(import.meta.dirname, '..'), contents: `
      import { SanctionsStore } from './deploy/sanctions-store.mjs';
      import { getSanctionsStore } from './src/top-demand-sanctions.mjs';
      export class TestStore extends SanctionsStore {
        async refresh() { return { status: 'refreshed' }; }
        async inspect() { return { next_alarm: await this.ctx.storage.getAlarm(), ...this.status() }; }
      }
      export default { async fetch(request, env) {
        const name = new URL(request.url).pathname.slice(1);
        const store = name ? env.SANCTIONS_STORE.getByName(name) : getSanctionsStore(env.SANCTIONS_STORE);
        return Response.json(await store.inspect());
      } };
    ` },
    write: false, format: 'esm', bundle: true, platform: 'browser', external: ['node:*', 'cloudflare:workers'],
    plugins: [{ name: 'test-seed', setup(build) {
      build.onResolve({ filter: /sanctions-snapshot\.json$/ }, () => ({ path: 'seed', namespace: 'fixture' }));
      build.onLoad({ filter: /^seed$/, namespace: 'fixture' }, () => ({
        loader: 'json', contents: JSON.stringify({ checkedAt: 0, expiresAt: 0, publications: [] })
      }));
    } }]
  });
  const config = {
    name, compatibilityDate: '2026-10-26', compatibilityFlags: ['nodejs_compat'],
    exports: { TestStore: { type: 'durable-object', storage: 'sqlite' } },
    env: { SANCTIONS_STORE: { type: 'durable-object', worker: name, exportName: 'TestStore' } },
    manifest: { mainModule, modules: { [mainModule]: { type: 'esm', contents: output.outputFiles[0].text } } }
  };
  const worker = new Miniflare({ workers: [{ config }] });
  async function state(path = '/') {
    const response = await worker.dispatchFetch(`https://example.test${path}`);
    assert.equal(response.status, 200, response.status === 200 ? undefined : await response.text());
    return response.json();
  }
  try {
    const [canonical, retired] = await Promise.all([state(), state('/ofac-publication')]);
    assert.equal(typeof canonical.next_alarm, 'number');
    assert.equal(retired.next_alarm, null);
    assert.equal(retired.last_refresh, null);
    const deadline = Date.now() + 8000;
    let after;
    do {
      await wait(100);
      after = await state();
    } while (after.last_refresh?.status !== 'refreshed' && Date.now() < deadline);
    assert.equal(after.last_refresh?.status, 'refreshed');
    assert(after.next_alarm > Date.now() + 19 * 60 * 1000);
    assert.deepEqual(await state('/ofac-publication'), retired);
  } finally {
    await worker.dispose();
  }
});
