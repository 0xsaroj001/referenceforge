import {createComparatorExecutor} from './comparator-runnable.mjs';

export function createFamilyComparator(module, identity) {
  const wasm = new WebAssembly.Instance(module).exports;
  const ids = {CRYPTO_PRICE: 101, CURRENCY_EXCHANGE: 102, SSL_VERIFICATION: 103};
  if (!Object.hasOwn(ids, identity.family) || ids[identity.family] !== identity.family_id || typeof wasm.referenceforge_family_id !== 'function' ||
      wasm.referenceforge_family_id() !== identity.family_id) throw new Error('FAMILY_ARTIFACT_MISMATCH');
  const executor=createComparatorExecutor(module,Object.freeze({...identity,max_inflight_requests:8}));
  let inflight=0;
  return {async fetch(request){
    if(new URL(request.url).pathname!=='/run'||request.method!=='POST')return executor.fetch(request);
    if(inflight>=8){
      // Cancel this request's stream without waiting for a noncooperating source.
      request.body?.cancel().catch(()=>{});
      return Response.json({error:'CAPACITY_EXCEEDED'},{status:503,headers:{'retry-after':'1','cache-control':'no-store'}});
    }
    inflight++;
    try{return await executor.fetch(request);}finally{inflight--;}
  }};
}
