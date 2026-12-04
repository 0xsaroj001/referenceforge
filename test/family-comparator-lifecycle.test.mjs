import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createFamilyComparator} from '../src/family-comparator.mjs';
const identity=JSON.parse(await readFile('dist/three-evaluators/CRYPTO_PRICE/identity.json','utf8'));
const module=await WebAssembly.compile(await readFile('dist/three-evaluators/CRYPTO_PRICE/public/CRYPTO_PRICE.wasm'));
const body='{"batch":[{"ground_truth_value":1,"miner_value":1,"spec":[0,0]}]}';
function stalled(){let cancelled=0,control;const abort=new AbortController();const request=new Request('http://local/run',{method:'POST',headers:{'content-type':'application/json'},signal:abort.signal,duplex:'half',body:new ReadableStream({start(c){control=c;},cancel(){cancelled++;return new Promise(()=>{});}})});return {request,abort,control,cancelled:()=>cancelled};}
async function within(promise){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Cancellation did not finish promptly')),500);})]);}finally{clearTimeout(timer);}}
test('caller abort releases request reader without waiting for stalled cancel hook',async()=>{
  const app=createFamilyComparator(module,identity),s=stalled(),pending=app.fetch(s.request);s.abort.abort();
  const r=await within(pending);assert.equal(r.status,408);assert.equal((await r.json()).error,'REQUEST_ABORTED');assert.equal(s.cancelled(),1);assert.equal(s.request.body.locked,false);
});
test('already-aborted request refuses immediately',async()=>{
  const app=createFamilyComparator(module,identity),s=stalled();s.abort.abort();assert.equal((await within(app.fetch(s.request))).status,408);
});
test('eight blocked requests cap admission, health remains available, abort restores capacity',async()=>{
  const app=createFamilyComparator(module,identity),streams=Array.from({length:8},stalled),pending=streams.map(s=>app.fetch(s.request));
  try{
    const extra=stalled(),r=await within(app.fetch(extra.request));assert.equal(r.status,503);assert.equal(r.headers.get('retry-after'),'1');assert.equal(extra.cancelled(),1);
    assert.equal((await app.fetch(new Request('http://local/health'))).status,200);
  }finally{streams.forEach(s=>s.abort.abort());await within(Promise.all(pending));}
  assert.equal((await app.fetch(new Request('http://local/run',{method:'POST',headers:{'content-type':'application/json'},body}))).status,200);
});
test('capacity is isolated between executors and error responses restore slots',async()=>{
  const first=createFamilyComparator(module,identity),second=createFamilyComparator(module,identity),streams=Array.from({length:8},stalled),pending=streams.map(s=>first.fetch(s.request));
  try{for(let i=0;i<12;i++)assert.equal((await second.fetch(new Request('http://local/run',{method:'POST',headers:{'content-type':'application/json'},body:'invalid'}))).status,400);}
  finally{streams.forEach(s=>s.abort.abort());await within(Promise.all(pending));}
});
test('endpoint identity is a snapshot, not caller-mutable state',async()=>{
  const mutable={...identity},app=createFamilyComparator(module,mutable);mutable.family='WRONG';mutable.artifact_sha256='wrong';
  const h=await(await app.fetch(new Request('http://local/health'))).json();assert.equal(h.family,identity.family);assert.equal(h.artifact_sha256,identity.artifact_sha256);assert.equal(h.max_inflight_requests,8);
});
