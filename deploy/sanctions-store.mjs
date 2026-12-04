import { DurableObject } from 'cloudflare:workers';
import seed from '../dist/ofac/sanctions-snapshot.json';
import { createDemandSources } from '../src/demand-sources.mjs';
import { prepareSanctionsSnapshot, sanctionsEndpoint, sanctionsStoreName } from '../src/top-demand-sanctions.mjs';

// One publication index coordinates refreshes for the OFAC dataset.
export class SanctionsStore extends DurableObject {
  #active;

  constructor(ctx, env) {
    super(ctx, env);
    this.#active = ctx.id.equals(env.SANCTIONS_STORE.idFromName(sanctionsStoreName));
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS snapshot_parts (part INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    const rows = ctx.storage.sql.exec('SELECT value FROM snapshot_parts ORDER BY part').toArray();
    const stored = rows.length ? JSON.parse(rows.map(row => row.value).join('')) : null;
    this.snapshot = stored?.checkedAt > seed.checkedAt ? stored : seed;
    this.refreshing = false;
    ctx.blockConcurrencyWhile(async () => {
      this.lastRefresh = await ctx.storage.get('refresh_status') ?? null;
      // Preserve an existing retry when requests wake an expired or empty store.
      if (this.#active && await ctx.storage.getAlarm() === null) {
        await ctx.storage.setAlarm(Date.now() + 1000);
      }
    });
  }

  status() {
    const { checkedAt, expiresAt, publications } = this.snapshot;
    return {
      available: checkedAt <= Date.now() && expiresAt > Date.now(),
      checked_at: new Date(checkedAt).toISOString(),
      expires_at: new Date(expiresAt).toISOString(),
      last_refresh: this.lastRefresh,
      publications
    };
  }

  async screen(name) {
    try {
      return await sanctionsEndpoint.handler({ name }, {
        answer: createDemandSources(fetch, Date.now).answer,
        now: Date.now,
        sanctionsSnapshot: this.snapshot
      });
    } catch (error) {
      return { failure: {
        code: error.code ?? 'SANCTIONS_SNAPSHOT_UNAVAILABLE',
        status: error.status ?? 503,
        message: error.code ? error.message : 'The sanctions snapshot could not be read.'
      } };
    }
  }

  async refresh(sourceFailures) {
    if (this.refreshing) return { status: 'in_progress' };
    this.refreshing = true;
    try {
      const next = await prepareSanctionsSnapshot({ onFailure: detail => sourceFailures.push(detail) });
      const encoded = JSON.stringify(next);
      this.ctx.storage.transactionSync(() => {
        this.ctx.storage.sql.exec('DELETE FROM snapshot_parts');
        for (let offset = 0, part = 0; offset < encoded.length; offset += 131072, part++) {
          this.ctx.storage.sql.exec('INSERT INTO snapshot_parts (part, value) VALUES (?, ?)', part, encoded.slice(offset, offset + 131072));
        }
      });
      this.snapshot = next;
      return { status: 'refreshed', ...this.status() };
    } finally {
      this.refreshing = false;
    }
  }

  async alarm() {
    if (!this.#active) return;
    let delay = 20 * 60 * 1000;
    const attemptAt = new Date().toISOString();
    const sourceFailures = [];
    this.lastRefresh = { attempted_at: attemptAt, status: 'running' };
    await this.ctx.storage.put('refresh_status', this.lastRefresh);
    try {
      const result = await this.refresh(sourceFailures);
      this.lastRefresh = { attempted_at: attemptAt, status: result.status };
      console.log(JSON.stringify({ service: 'ReferenceForge', event: 'sanctions_refresh', ...result }));
    } catch (error) {
      delay = 5 * 60 * 1000;
      this.lastRefresh = { attempted_at: attemptAt, status: 'failed', code: error.code ?? 'SNAPSHOT_STORAGE_FAILURE' };
      if (sourceFailures.length) this.lastRefresh.source_failures = sourceFailures;
      console.warn(JSON.stringify({
        service: 'ReferenceForge', event: 'sanctions_refresh_failed',
        code: error.code ?? 'SNAPSHOT_STORAGE_FAILURE', ...this.status()
      }));
    } finally {
      try {
        await this.ctx.storage.put('refresh_status', this.lastRefresh);
      } finally {
        await this.ctx.storage.setAlarm(Date.now() + delay);
      }
    }
  }
}
