import { createHash } from 'node:crypto';
import { ServiceError } from './errors.mjs';
import { abortable, boundedBytes, boundedText, digest, pause } from './onchain/rpc.mjs';

export function refuse(code, message, status = 422) {
  throw new ServiceError(code, message, status);
}

export function sourceCheck(condition) {
  if (!condition) refuse('INVALID_SOURCE_RESULT', 'The source response failed identity, format or range checks.', 502);
}

export function inputText(value, name) {
  if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f]/.test(value)) {
    refuse('INVALID_PARAMETER', 'Supply a nonempty ' + name + '.');
  }
  return value.trim();
}

export function httpsLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function queryUrl(base, params) {
  const url = new URL(base);
  url.search = new URLSearchParams(params);
  return url.href;
}

export function calendarDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

const transientStatus = new Set([408, 429, 500, 502, 503, 504]);

function reusableUntil(response, at, requestedMs) {
  const control = response.headers.get('cache-control') ?? '';
  if (/\b(?:no-store|no-cache|private)\b/i.test(control) || response.headers.get('vary') === '*') return at;
  const shared = /\bs-maxage=(\d+)\b/i.exec(control), ordinary = /(?:^|[, ])max-age=(\d+)\b/i.exec(control);
  const seconds = Number((shared ?? ordinary)?.[1] ?? 0);
  const age = Number(response.headers.get('age') ?? 0);
  const date = Date.parse(response.headers.get('date') ?? '');
  if (!Number.isFinite(age) || age < 0 || !Number.isSafeInteger(seconds)) return at;
  const elapsed = Math.max(age * 1000, Number.isFinite(date) ? at - date : 0);
  return at + Math.max(0, Math.min(requestedMs, seconds * 1000 - elapsed));
}

export function createDemandSources(fetchImpl, now, { retryPublicReads = false } = {}) {
  async function read(url, signal, { limit = 256_000, format = 'json', headers = {}, allowRedirect, timeoutMs = 8000, onFailure, retryTransient = retryPublicReads && !allowRedirect, reuseLimitMs = 0, jsonBody } = {}) {
    const started = performance.now();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    let response, raw, redirected, stage = 'source_request', retried = false;
    try {
      const options = { redirect: 'manual', signal: deadline,
        ...(jsonBody === undefined ? {} : { method: 'POST', body: JSON.stringify(jsonBody) }), headers: {
        accept: { json: 'application/json', rss: 'application/rss+xml', csv: 'text/csv', html: 'text/html',
          xml: 'application/xml, text/xml', text: 'text/plain', bytes: 'application/zip' }[format],
        'user-agent': 'ReferenceForge (https://referenceforge.0xsaroj001.workers.dev)',
        ...(jsonBody === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers
      } };
      deadline.throwIfAborted();
      response = await abortable(fetchImpl(url, options), deadline);
      if (retryTransient && transientStatus.has(response.status) && !deadline.aborted) {
        const retryAfter = response.headers.get('retry-after');
        const requestedMs = retryAfter === null ? 0 : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now();
        const delay = Math.max(150, requestedMs);
        const remaining = timeoutMs - (performance.now() - started);
        // Keep one attempt in reserve and leave long cooldowns to the caller.
        if (Number.isFinite(delay) && delay <= 1000 && remaining >= delay + 1000) {
          void response.body?.cancel().catch(() => {});
          await pause(delay, deadline);
          if (deadline.aborted) throw deadline.reason;
          stage = 'source_retry';
          retried = true;
          response = undefined;
          response = await abortable(fetchImpl(url, options), deadline);
        }
      }
      if (allowRedirect && [301, 302, 303, 307, 308].includes(response.status)) {
        stage = 'source_redirect';
        const next = new URL(response.headers.get('location') ?? '', url);
        redirected = allowRedirect(next);
        // Redirects carry no data we use. Discard the body without delaying the download.
        void response.body?.cancel().catch(() => {});
        if (!redirected) throw new Error('redirect outside the source allowlist');
        stage = 'download_request';
        response = undefined;
        response = await abortable(fetchImpl(next.href, options), deadline);
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new Error('non-success response');
      }
      stage = redirected ? 'download_body' : 'source_body';
      raw = await (format === 'bytes' ? boundedBytes : boundedText)(response, limit, deadline);
    } catch {
      onFailure?.({ stage, http_status: response?.status ?? null, timed_out: deadline.aborted });
      refuse('SOURCE_UNAVAILABLE', 'A required public source failed, timed out or exceeded its response limit.', 503);
    }
    let data = raw;
    if (format === 'json') {
      try { data = JSON.parse(raw); } catch { sourceCheck(false); }
    }
    const receivedAt = now();
    return { data, redirected, ...(reuseLimitMs > 0 ? { reusableUntil: reusableUntil(response, receivedAt, reuseLimitMs) } : {}), source: {
      source_url: url, fetched_at: new Date(receivedAt).toISOString(),
      payload_sha256: format === 'bytes' ? createHash('sha256').update(raw).digest('hex') : await digest(raw),
      ...(retried ? { retried: true } : {})
    } };
  }

  function answer(answer, policy, sources, extraEvidence = {}) {
    return { answer, policy, result: { status: 'ok', verified_answer: true, fallback: false, sources, ...extraEvidence } };
  }
  return { read, answer };
}

export function demandRoute(intent, suffix, versions, description, params, output, handler, omitted = []) {
  return { intent, path: '/v2/' + suffix, versions, description, params, output, handler, omitted };
}

export function parameter(name, description, type = 'string') {
  return { name, type, description };
}
