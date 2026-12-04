import { ServiceError } from '../errors.mjs';

export async function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    // The caller may already have started an operation before checking the
    // signal. Observe a late rejection even when no wait is possible.
    Promise.resolve(promise).catch(() => {});
    throw new Error('deadline');
  }
  let abort;
  const stopped = new Promise((_, reject) => { abort = () => reject(new Error('deadline')); signal.addEventListener('abort', abort, { once: true }); });
  try { return await Promise.race([promise, stopped]); }
  finally { signal.removeEventListener('abort', abort); }
}
export async function digest(text) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), b => b.toString(16).padStart(2, '0')).join('');
}
export async function boundedBytes(response, limit, signal) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  let size = 0; const parts = [];
  try {
    for (;;) {
      if (signal?.aborted) throw new Error('deadline');
      const { done, value } = await abortable(reader.read(), signal); if (done) break;
      size += value.length;
      if (size > limit) throw new Error('response too large');
      parts.push(value);
    }
  } finally {
    // Underlying-source cancel hooks may themselves return a stalled promise.
    // Cleanup must not defeat the caller's deadline or the response-size bound.
    const cleanupDeadline=AbortSignal.timeout(100);
    const cleanupSignal=signal?AbortSignal.any([signal,cleanupDeadline]):cleanupDeadline;
    try { await abortable(reader.cancel(),cleanupSignal); } catch {}
    finally { reader.releaseLock(); }
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}
export async function boundedText(response, limit, signal) {
  return new TextDecoder('utf-8', { fatal: true }).decode(await boundedBytes(response, limit, signal));
}
const METHODS = new Set(['eth_chainId', 'eth_gasPrice', 'eth_getBlockByNumber', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getBalance', 'eth_getTransactionCount', 'eth_getCode', 'eth_call']);
const retryableHttp = new Set([408, 429, 500, 502, 503, 504]);
export function pause(ms,signal) {
  if(signal.aborted)return Promise.reject(new Error('deadline'));
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(new Error('deadline'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}
export function createRpcSession(network, { fetchImpl = fetch, signal, rpcTimeoutMs = 1800, firstAttemptMs, onRpcError=()=>{} } = {}) {
  if (network.providers.length !== 2 || new Set(network.providers.map(x=>x.operator)).size !== 2 || new Set(network.providers.map(x=>new URL(x.url).host)).size !== 2) throw new Error('Configure two separately operated RPC endpoints');
  let requests = 0, methods = 0, rateLimitRetries=0, transientRetries=0, timeoutRetries=0;
  const evidence = network.providers.map(p => ({ operator: p.operator, batches: [] }));
  async function batch(index, calls) {
    if (!calls.length || calls.length > 5 || calls.some(x=>!METHODS.has(x.method))) throw new Error('Read-only RPC budget violation');
    const batchLimit=network.providers[index].maxBatchItems??5;
    if(!Number.isInteger(batchLimit)||batchLimit<1||batchLimit>5)throw new Error('Invalid configured RPC batch size');
    if(calls.length>batchLimit) {
      const result=[];
      for(let offset=0;offset<calls.length;offset+=batchLimit)result.push(...await batch(index,calls.slice(offset,offset+batchLimit)));
      return result;
    }
    const started = performance.now();
    let stage='request',httpStatus=null,rpcCode=null;
    try {
      const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(rpcTimeoutMs)]) : AbortSignal.timeout(rpcTimeoutMs);
      const body = calls.map((call, i) => ({ jsonrpc: '2.0', id: i + 1, method: call.method, params: call.params ?? [] }));
      let raw,attempts=0;
      for(let attempt=0;attempt<2;attempt++) {
        deadline.throwIfAborted();
        const attemptCap = attempt === 0 && firstAttemptMs < rpcTimeoutMs ? AbortSignal.timeout(firstAttemptMs) : null;
        const attemptSignal = attemptCap ? AbortSignal.any([deadline, attemptCap]) : deadline;
        if(++requests>16)throw new Error('RPC request budget exceeded');
        methods+=calls.length;attempts++;
        stage='request';httpStatus=null;
        let r;
        try {
          r=await abortable(fetchImpl(network.providers[index].url,{method:'POST',headers:{...network.providers[index].headers,'content-type':'application/json'},redirect:'manual',body:JSON.stringify(body),signal:attemptSignal}),attemptSignal);
          httpStatus=r.status;
          if(r.ok){stage='body';raw=await boundedText(r,2_097_152,attemptSignal);break;}
        } catch (error) {
          if(!attemptCap?.aborted || deadline.aborted)throw error;
          timeoutRetries++;
          continue;
        }
        if(retryableHttp.has(r.status)&&attempt===0) {
          const header=r.headers.get('retry-after');
          const delay=header===null?(r.status===429?400:150):/^[0-9]+(?:\.[0-9]+)?$/.test(header)?Number(header)*1000:Math.max(0,Date.parse(header)-Date.now());
          void r.body?.cancel().catch(()=>{});
          // Respect long Retry-After instead of retrying earlier to meet a target.
          if(!Number.isFinite(delay)||delay>1000||performance.now()-started+delay>=rpcTimeoutMs)throw new Error('Upstream wait exceeds the bounded request budget');
          stage=r.status===429?'rate_backoff':'upstream_backoff';
          await pause(delay,deadline);
          if(r.status===429)rateLimitRetries++;else transientRetries++;
          continue;
        }
        void r.body?.cancel().catch(()=>{});
        throw new Error('HTTP');
      }
      stage='batch_validation';
      const rows = JSON.parse(raw);
      stage='batch_validation';rpcCode=typeof rows?.error?.code==='number'?rows.error.code:null;
      if (!Array.isArray(rows) || rows.length !== calls.length) throw new Error('batch shape');
      const found = new Map();
      for (const row of rows) {
        if(typeof row?.error?.code==='number')rpcCode=row.error.code;
        if (!row || row.jsonrpc !== '2.0' || !Number.isInteger(row.id) || row.id < 1 || row.id > calls.length || found.has(row.id) || Object.hasOwn(row, 'error') || !Object.hasOwn(row, 'result')) throw new Error('RPC result');
        found.set(row.id, row.result);
      }
      evidence[index].batches.push({ methods: calls.map(x=>x.method),attempts, response_sha256: await digest(raw), duration_ms: Math.round((performance.now()-started)*1000)/1000 });
      return calls.map((_, i)=>found.get(i+1));
    } catch {
      try{onRpcError({operator:network.providers[index].operator,stage,http_status:httpStatus,rpc_code:rpcCode,duration_ms:Math.round(performance.now()-started)});}catch{}
      // Do not leak provider URLs, credentials or raw library/request errors.
      throw new ServiceError('RPC_UNAVAILABLE', 'One of the two independent RPC sources failed, timed out, exceeded bounds or returned an invalid response. No single-source fallback.', 503);
    }
  }
  return { batch, both: async calls => {
    const results=await Promise.allSettled([batch(0,calls),batch(1,calls)]);
    const failed=results.find(x=>x.status==='rejected');if(failed)throw failed.reason;
    return results.map(x=>x.value);
  }, evidence, stats: () => ({ http_requests: requests, rpc_methods: methods,rate_limit_retries:rateLimitRetries,
    ...(transientRetries ? { transient_http_retries: transientRetries } : {}),
    ...(timeoutRetries ? { timeout_retries: timeoutRetries } : {}) }) };
}

export async function withRpcReserve(network, reserve, options, run) {
  if (!reserve) return { value: await run(createRpcSession(network, options)) };
  const unavailable = new Set();
  const first = createRpcSession(network, { ...options, onRpcError(detail) {
    unavailable.add(detail.operator);
    options.onRpcError?.(detail);
  } });
  try {
    return { value: await run(first) };
  } catch (error) {
    if (error.code !== 'RPC_UNAVAILABLE' || unavailable.size !== 1 || options.signal?.aborted) throw error;
    const [failed] = unavailable;
    const replacement = { ...network, providers: network.providers.map(provider => provider.operator === failed ? reserve : provider) };
    // Restart from chain and head verification. Partial answers from the
    // failed pair do not count as evidence for the replacement pair.
    const value = await run(createRpcSession(replacement, options));
    return { value, recovery: { unavailable_operator: failed, replacement_operator: reserve.operator, prior_rpc_cost: first.stats() } };
  }
}
